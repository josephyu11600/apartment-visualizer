/** Runs in headless Chrome (see build.mjs): builds a model, exports it, opens it again the way the app does, and photographs it. */
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { importModel, loadImported } from '../../src/catalog/import';
import { Parts } from '../../src/catalog/geometry';
import { createMaterialLibrary } from '../../src/materials/library';
import { solveCameras, trace, type CameraFit } from './camera';
import { kit, type FurnitureModel } from './kit';

const SIZE = 800;
const INK = '#c2410c';

function studio() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  // Bright enough that a plain surface facing the light comes out in its own colour, as in a shop's photo.
  renderer.toneMappingExposure = 0.72;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#ffffff');
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.9;
  const key = new THREE.DirectionalLight(0xffffff, 0.9);
  key.position.set(-2, 4, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = 0.01;
  key.shadow.radius = 6;
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 12 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.1 }));
  floor.receiveShadow = true;
  scene.add(key, floor);
  return { renderer, scene, floor };
}

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); return { c, g }; };
const label = (g: CanvasRenderingContext2D, text: string, x: number, y: number, color = '#333') => { g.font = '600 20px system-ui'; g.lineWidth = 5; g.strokeStyle = '#fff'; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y); };
const picture = (url: string) => new Promise<HTMLImageElement>((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => fail(new Error('A photo could not be read.')); i.src = url; });

/** Materials on which some separate part has its surface facing inwards, by the sign of the volume it encloses. */
function insideOut(group: THREE.Object3D): string[] {
  const bad: string[] = [];
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const p = mesh.geometry.getAttribute('position'), index = mesh.geometry.index!, parent = Array.from({ length: p.count }, (_, i) => i);
    const find = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
    // Points in the same place belong together even where an edge or a seam in the grain keeps them apart.
    const seen = new Map<string, number>();
    for (let i = 0; i < p.count; i++) {
      const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 2e4)).join();
      if (seen.has(key)) parent[find(i)] = find(seen.get(key)!); else seen.set(key, i);
    }
    for (let i = 0; i < index.count; i += 3) { parent[find(index.getX(i + 1))] = find(index.getX(i)); parent[find(index.getX(i + 2))] = find(index.getX(i)); }
    const volume = new Map<number, number>(), middle = new THREE.Box3().setFromBufferAttribute(p as THREE.BufferAttribute).getCenter(new THREE.Vector3());
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(p, index.getX(i)).sub(middle); b.fromBufferAttribute(p, index.getX(i + 1)).sub(middle); c.fromBufferAttribute(p, index.getX(i + 2)).sub(middle);
      const part = find(index.getX(i));
      volume.set(part, (volume.get(part) ?? 0) + a.dot(b.cross(c)) / 6);
    }
    if ([...volume.values()].some((v) => v < -1e-7)) bad.push((mesh.material as THREE.Material).name);
  });
  return bad;
}

/** The exporter wants pictures it can draw, and the app's maps are raw pixels. */
function drawn(texture: THREE.Texture) {
  const { data, width, height } = texture.image as { data?: Uint8Array; width: number; height: number };
  if (!data) return;
  const { c, g } = canvas(width, height);
  g.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  texture.image = c;
  (texture as { isDataTexture?: boolean }).isDataTexture = false;
}

export interface Result { glb: string; views: string; compare: { picture: string; fit: CameraFit; traces: { name: string; points: [number, number, number][] }[]; colours: { name: string; photo: string; model: string; factor: number[] }[] }[]; sizes: Record<string, number>; report: Record<string, unknown>; problems: string[] }

async function run(source: FurnitureModel, photos: string[]): Promise<Result> {
  // Photos without marked points can't be compared yet.
  const model = { ...source, photos: source.photos?.filter((p) => p.points.length) };
  const problems: string[] = [];
  const materials = createMaterialLibrary({ size: 512 });
  const parts = new Parts();
  model.build({ ...kit, materials, parts });
  const group = parts.build();
  group.name = model.name;

  const bounds = new THREE.Box3().setFromObject(group), size = bounds.getSize(new THREE.Vector3()).toArray();
  size.forEach((v, i) => {
    if (Math.abs(v - model.dims[i]!) > 0.005) problems.push(`${['width', 'height', 'depth'][i]} is ${(v * 100).toFixed(1)} cm, should be ${(model.dims[i]! * 100).toFixed(1)} cm`);
  });
  if (model.mount !== 'wall' && model.mount !== 'ceiling' && Math.abs(bounds.min.y) > 0.002) problems.push(`its lowest point is at y = ${(bounds.min.y * 100).toFixed(1)} cm, should be 0`);
  let triangles = 0;
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const v of mesh.geometry.getAttribute('position').array) if (!Number.isFinite(v)) { problems.push(`broken geometry in ${(mesh.material as THREE.Material).name}`); break; }
    // Neighbouring triangles share their points: a fifth of the size.
    mesh.geometry = mergeVertices(mesh.geometry, 1e-5);
    // glTF keeps roughness and metalness in one picture, which the app's maps already are: metalness is 1 throughout.
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.metalnessMap ??= material.roughnessMap;
    for (const t of [material.map, material.normalMap, material.roughnessMap]) if (t) drawn(t);
    triangles += mesh.geometry.index!.count / 3;
  });
  for (const name of insideOut(group)) problems.push(`the surface of ${name} faces inwards: a part is inside out`);
  if (triangles > 200_000) problems.push(`${Math.round(triangles / 1000)}k triangles is heavy for a phone; aim for under 100k`);

  const buffer = (await new GLTFExporter().parseAsync(group, { binary: true })) as ArrayBuffer;
  // From here on, what the app itself reads from the file.
  const file = new File([buffer], `${model.name}.glb`);
  const { asset, warnings } = await importModel(file, { mount: model.mount, name: model.name });
  problems.push(...warnings);
  const opened = await loadImported(asset);

  const { renderer, scene, floor } = studio();
  scene.add(opened);
  const box = new THREE.Box3().setFromObject(opened);
  floor.position.y = box.min.y - 0.0005;
  const middle = box.getCenter(new THREE.Vector3()), ball = box.getBoundingSphere(new THREE.Sphere());

  const views = canvas(SIZE * 3, SIZE * 2);
  const flat = (Math.max(...size) / 2) * 1.15;
  const angles: [string, THREE.Vector3, boolean][] = [
    ['front', new THREE.Vector3(0, 0, 1), true], ['right side', new THREE.Vector3(1, 0, 0), true], ['top, front at the bottom', new THREE.Vector3(0, 1, 0.0001), true],
    ['three-quarter', new THREE.Vector3(0.75, 0.5, 1), false], ['back', new THREE.Vector3(-0.75, 0.45, -1), false], ['low', new THREE.Vector3(-0.8, 0.02, 0.8), false],
  ];
  angles.forEach(([name, direction, ortho], i) => {
    const camera = ortho ? new THREE.OrthographicCamera(-flat, flat, flat, -flat, 0.01, 50) : new THREE.PerspectiveCamera(26, 1, 0.01, 50);
    camera.position.copy(direction).normalize().multiplyScalar(ortho ? 10 : ball.radius / Math.sin(THREE.MathUtils.degToRad(13)) * 1.02).add(middle);
    camera.lookAt(middle);
    floor.visible = !ortho;
    renderer.render(scene, camera);
    const x = (i % 3) * SIZE, y = Math.floor(i / 3) * SIZE;
    views.g.drawImage(renderer.domElement, x, y);
    if (ortho) {
      // A 10 cm grid, to read proportions off.
      views.g.strokeStyle = 'rgba(30,90,160,.16)';
      views.g.lineWidth = 1;
      const px = SIZE / (2 * flat), baseY = name.startsWith('top') ? SIZE / 2 : SIZE / 2 + (middle.y - box.min.y) * px;
      views.g.beginPath();
      for (let k = -40; k <= 40; k++) {
        const gx = SIZE / 2 + k * 0.1 * px, gy = baseY + k * 0.1 * px;
        if (gx > 0 && gx < SIZE) { views.g.moveTo(x + gx, y); views.g.lineTo(x + gx, y + SIZE); }
        if (gy > 0 && gy < SIZE) { views.g.moveTo(x, y + gy); views.g.lineTo(x + SIZE, y + gy); }
      }
      views.g.stroke();
    }
    label(views.g, ortho ? `${name} (10 cm grid)` : name, x + 14, y + 30);
  });
  floor.visible = true;

  const compare: Result['compare'] = [];
  const pictures = await Promise.all(photos.map(picture));
  const shots = (model.photos ?? []).map((match, i) => ({ marks: match.points.map(([pixel, world]) => ({ pixel, world })), width: pictures[i]!.naturalWidth, height: pictures[i]!.naturalHeight }));
  const { fits, sizes } = shots.length ? solveCameras(shots, model.unknowns) : { fits: [], sizes: {} };
  for (const [i, match] of (model.photos ?? []).entries()) {
    const photo = pictures[i]!, fit = fits[i]!, { width: W, height: H } = shots[i]!;
    const k = Math.min(900 / W, 900 / H), w = Math.round(W * k), h = Math.round(H * k);
    renderer.setSize(w, h, false);
    renderer.render(scene, fit.camera);
    const raw = canvas(w * 2, h);
    raw.g.drawImage(photo, 0, 0, w, h);
    raw.g.drawImage(renderer.domElement, w, 0, w, h);
    const sheet = canvas(w * 3, h + 40);
    sheet.g.drawImage(photo, 0, 40, w, h);
    sheet.g.drawImage(renderer.domElement, w, 40, w, h);
    sheet.g.drawImage(photo, w * 2, 40, w, h);
    sheet.g.globalAlpha = 0.5;
    sheet.g.drawImage(renderer.domElement, w * 2, 40, w, h);
    sheet.g.globalAlpha = 1;
    label(sheet.g, 'photo, with the marked points', 10, 28); label(sheet.g, 'model, same camera', w + 10, 28); label(sheet.g, 'both', w * 2 + 10, 28);
    match.points.forEach(([pixel, , name], n) => {
      const [x, y] = [pixel[0] * k, pixel[1] * k + 40], [px, py] = [fit.projected[n]![0] * k, fit.projected[n]![1] * k + 40];
      for (const shift of [0, 2 * w]) {
        sheet.g.strokeStyle = INK; sheet.g.lineWidth = 2;
        sheet.g.beginPath(); sheet.g.arc(x + shift, y, 5, 0, 7); sheet.g.moveTo(x + shift, y); sheet.g.lineTo(px + shift, py); sheet.g.stroke();
      }
      sheet.g.font = '12px system-ui'; sheet.g.fillStyle = INK; sheet.g.fillText(name ?? String(n + 1), x + 7, y - 5);
    });
    // Averages over a small patch, compared in linear light, which is what materials are tinted in.
    const patch = (x: number, y: number) => {
      const size = Math.max(3, Math.round(w / 60)), { data } = raw.g.getImageData(Math.round(x - size / 2), Math.round(y - size / 2), size, size), sum = new THREE.Color(0, 0, 0);
      for (let n = 0; n < data.length; n += 4) sum.add(new THREE.Color().setRGB(data[n]! / 255, data[n + 1]! / 255, data[n + 2]! / 255, THREE.SRGBColorSpace));
      return sum.multiplyScalar(4 / data.length);
    };
    const colours = (match.colours ?? []).map(({ name, pixel: [x, y] }) => {
      const real = patch(x * k, y * k), ours = patch(x * k + w, y * k);
      return { name, photo: `#${real.getHexString()}`, model: `#${ours.getHexString()}`, factor: [real.r / ours.r, real.g / ours.g, real.b / ours.b] };
    });
    compare.push({
      colours,
      picture: sheet.c.toDataURL('image/png'), fit: { ...fit, camera: undefined as never },
      traces: (match.trace ?? []).map((t) => ({ name: t.name, points: trace(fit, shots[i]!, t.axis, t.at, t.pixels) })),
    });
  }

  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    glb: btoa(text), views: views.c.toDataURL('image/png'), compare, sizes, problems,
    report: { size: size.map((v) => +(v * 100).toFixed(1)), triangles, megabytes: +(bytes.length / 1e6).toFixed(2), materials: group.children.length },
  };
}

Object.assign(window, { runModel: async (url: string, photos: string[]) => run(((await import(/* @vite-ignore */ url)) as { default: FurnitureModel }).default, photos), ready: true });
