import * as THREE from 'three';
import { cutMaterial } from '../apartment/geometry';
import { getAsset } from '../catalog';
import { tiltQuaternion, transformPoint } from '../catalog/orientation';
import { kelvinToRGB } from '../catalog/kelvin';
import { useStore } from '../store';
import { outdoorCopy } from './outdoorView';
import { sceneRefs } from './refs';
import type { SkyState } from './sun';

export interface PhotoStatus { message?: string; error?: string }

const cutPhoto = new THREE.MeshStandardMaterial({ color: '#a9a6a0', roughness: 1 });
const paneMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0, transmission: 1, ior: 1.5, thickness: 0 });

/** One NaN vertex (seen in broken model files) spreads through the whole render as white noise. */
function isFinite3D(geometry: THREE.BufferGeometry) {
  return (['position', 'normal', 'uv'] as const).every((name) => {
    const attribute = geometry.getAttribute(name);
    if (!attribute) return name !== 'position';
    for (let i = 0; i < attribute.count; i++) if (!Number.isFinite(attribute.getX(i) + attribute.getY(i) + (attribute.itemSize > 2 ? attribute.getZ(i) : 0))) return false;
    return true;
  });
}

/** A flat copy of what the live view shows, with real lights for every lamp and clear glass. */
export function buildPhotoScene() {
  const live = sceneRefs.scene!;
  const { items, imported, env } = useStore.getState();
  // From outside, the hidden roof lets daylight pour in; scale it to roughly what windows would admit.
  const daylight = sceneRefs.inside ? 1 : 0.1;
  const scene = new THREE.Scene();
  // White balance is a per-channel gain, so applying it to every light source gives the same image.
  const gain = sceneRefs.whiteBalance;
  const balance = (color: THREE.Color) => color.setRGB(color.r * gain.x, color.g * gain.y, color.b * gain.z);
  const emissive = new Map<THREE.Material, THREE.Material>();
  const material = (source: THREE.Material) => {
    if (source === cutMaterial) return cutPhoto;
    const m = source as THREE.MeshStandardMaterial;
    if (!m.emissive || m.emissiveIntensity === 0 || m.emissive.getHex() === 0) return source;
    if (!emissive.has(source)) { const copy = m.clone(); balance(copy.emissive); emissive.set(source, copy); }
    return emissive.get(source)!;
  };
  const copies = new Map<THREE.Material, THREE.Material>();
  const outdoor = (source: THREE.MeshStandardMaterial) => {
    if (!copies.has(source)) copies.set(source, outdoorCopy(material(source) as THREE.MeshStandardMaterial));
    return copies.get(source)!;
  };
  const visit = (o: THREE.Object3D, outdoors = false) => {
    if (!o.visible || o.userData.helper || o.userData.shadowOnly) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && isFinite3D(mesh.geometry)) {
      const glass = o.userData.glass || (mesh.material as THREE.Material).userData?.glass;
      const copy = new THREE.Mesh(mesh.geometry, glass ? paneMaterial : outdoors ? outdoor(mesh.material as THREE.MeshStandardMaterial) : material(mesh.material as THREE.Material));
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      if (glass) (copy as unknown as { visibleToShadowRays: boolean }).visibleToShadowRays = false;
      scene.add(copy);
    }
    o.children.forEach((child) => visit(child, outdoors));
  };
  live.updateMatrixWorld(true);
  for (const root of [sceneRefs.shell, sceneRefs.exterior, ...sceneRefs.items.values()]) if (root) visit(root, root === sceneRefs.exterior);

  const sky = live.userData.sky as SkyState;
  const sun = new THREE.DirectionalLight(balance(sky.lightColor.clone()), sky.lightIntensity * daylight);
  sun.position.copy(sky.lightDirection).multiplyScalar(50);
  scene.add(sun, sun.target);
  if (env.lampsOn) for (const item of items) {
    const spec = getAsset(item.assetId, imported)?.light;
    const group = sceneRefs.items.get(item.id);
    if (!spec || !item.light?.on || !group) continue;
    let emitters = 0;
    group.traverse((o) => { if (o.userData.emitter) emitters++; });
    // A glowing point-type lamp is its own light source; spots need their beam.
    if (emitters && (spec.kind === 'point' || spec.shaded)) continue;
    const asset = getAsset(item.assetId, imported)!;
    const position = new THREE.Vector3(...spec.offset.map((v, i) => v * item.dims[i]! / asset.dims[i]!) as [number, number, number]);
    transformPoint(position, asset, item);
    const direction = new THREE.Vector3(0, -1, 0).applyQuaternion(tiltQuaternion(item.tilt)).applyAxisAngle(THREE.Object3D.DEFAULT_UP, item.rotation);
    const color = balance(new THREE.Color(...kelvinToRGB(item.light.temperature)));
    if (spec.kind === 'spot') {
      const angle = THREE.MathUtils.degToRad((spec.angle ?? 60) / 2);
      const spot = new THREE.SpotLight(color, item.light.lumens / (2 * Math.PI * (1 - Math.cos(angle))) / 1000, 0, angle, 0.7);
      Object.assign(spot, { radius: 0.03 });
      spot.position.copy(position);
      spot.target.position.copy(position).add(direction);
      scene.add(spot, spot.target);
    } else {
      const point = new THREE.PointLight(color, item.light.lumens / (4 * Math.PI) / 1000);
      point.position.copy(position);
      scene.add(point);
    }
  }
  const environment = sceneRefs.sky!.clone();
  const pixels = Float32Array.from(sceneRefs.sky!.image.data as Float32Array);
  for (let i = 0; i < pixels.length; i += 4) { pixels[i]! *= gain.x; pixels[i + 1]! *= gain.y; pixels[i + 2]! *= gain.z; }
  environment.source = new THREE.Source({ data: pixels, width: sceneRefs.sky!.image.width, height: sceneRefs.sky!.image.height });
  environment.needsUpdate = true;
  scene.environment = environment;
  scene.environmentIntensity = daylight;
  if (sceneRefs.inside) scene.backgroundIntensity = live.backgroundIntensity;
  scene.background = sceneRefs.inside ? environment : sceneRefs.backdrop.clone().multiplyScalar(1 / sceneRefs.exposure);
  scene.updateMatrixWorld(true);
  return scene;
}

export async function startPhoto(canvas: HTMLCanvasElement, report: (s: PhotoStatus) => void, onClean: () => void, signal: AbortSignal) {
  if (!('gpu' in navigator)) throw new Error('This browser has no WebGPU. Use a current version of Chrome, Edge or Safari.');
  report({ message: 'Loading the photo renderer…' });
  const [{ WebGPURenderer }, { WebGPUPathTracer, OIDNDenoiser }, { initUNetFromURL }, weights] = await Promise.all([
    import('three/webgpu'),
    import('three-gpu-pathtracer/webgpu'),
    import('oidn-webgpu'),
    import('oidn-weights/rt_hdr_alb_nrm.tza?url'),
  ]);
  if (signal.aborted) return;

  const target = useStore.getState().photo.target;
  const setPhoto = (patch: { samples?: number; clean?: number }) => {
    const { photo, set } = useStore.getState();
    set({ photo: { ...photo, ...patch } });
  };
  const setSamples = (samples: number) => setPhoto({ samples: Math.min(target, Math.round(samples)) });
  setPhoto({ samples: 0, clean: 0 });
  // The denoiser runs whenever rendering pauses: give a clean preview early, then keep refining it.
  const stages = [...[16, 64, 200].filter((n) => n < target * 0.7), target];

  const renderer = new WebGPURenderer({ canvas, antialias: false, trackTimestamp: true });
  // Reads and denoising already under way must finish before the GPU device goes, or they fail loudly.
  let denoising = false;
  let clean = 0;
  signal.addEventListener('abort', () => {
    void renderer.setAnimationLoop(null);
    const deadline = performance.now() + 10_000;
    const finish = () => { if (denoising && performance.now() < deadline) setTimeout(finish, 200); else renderer.dispose(); };
    setTimeout(finish, 600);
  });
  await renderer.init();
  if (signal.aborted) return;
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement!;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h, false);
  };
  resize();
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = sceneRefs.exposure;

  const camera = sceneRefs.camera!.clone();
  const tracer = new WebGPUPathTracer(renderer);
  tracer.maxBounces = 10;
  tracer.maxSamples = stages[0]!;
  tracer.clampIndirect = 12;
  const denoiser = new OIDNDenoiser({ initUNetFromURL, auxWeightsUrl: weights.default });
  tracer.setDenoiser(denoiser);
  tracer.addEventListener('progress', (event: { stage: string; samples?: { avg: number } }) => {
    if (event.stage === 'building') report({ message: 'Building the scene…' });
    else if (event.stage === 'compiling') report({ message: 'Compiling the renderer. The first time can take a while…' });
    else if (event.stage === 'rendering') { report({}); if (event.samples) setSamples(event.samples.avg); }
    else if (event.stage === 'denoising') { denoising = true; if (!clean) report({ message: 'Cleaning up noise…' }); }
  });
  tracer.addEventListener('complete', () => {
    denoising = false;
    if (signal.aborted) return;
    setPhoto({ samples: tracer.maxSamples, clean: ++clean });
    report({});
    onClean();
    const next = stages[clean];
    if (next) setTimeout(() => { if (!signal.aborted) tracer.maxSamples = next; }, 100);
  });

  report({ message: 'Building the scene…' });
  await tracer.setScene(buildPhotoScene(), camera);
  if (signal.aborted) return;
  const onResize = () => { resize(); camera.aspect = canvas.clientWidth / canvas.clientHeight; camera.updateProjectionMatrix(); tracer.updateCamera(); };
  window.addEventListener('resize', onResize);
  signal.addEventListener('abort', () => window.removeEventListener('resize', onResize));
  renderer.setAnimationLoop(() => tracer.renderSample());
}
