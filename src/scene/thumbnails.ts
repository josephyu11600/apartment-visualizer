/** Catalogue thumbnails: one shared offscreen renderer, one asset at a time. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createItem, itemObject } from '../catalog';
import type { Asset } from '../catalog/types';
import { texturesReady } from '../materials/queue';

const SIZE = 256;
const cache = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();
let studio: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;

function getStudio() {
  if (studio) return studio;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xfff4e8, 1.6);
  key.position.set(-2, 4, 3);
  scene.add(key);
  studio = { renderer, scene, camera: new THREE.PerspectiveCamera(24, 1, 0.01, 100) };
  return studio;
}

async function render(asset: Asset): Promise<string> {
  // Yield first so input and painting come between two thumbnails.
  await new Promise((done) => setTimeout(done, 16));
  const item = createItem(asset, [0, 0, 0], 0);
  if (item.light) item.light = { ...item.light, on: false };
  const model = await itemObject(asset, item);
  await texturesReady();
  const { renderer, scene, camera } = getStudio();
  scene.add(model);
  const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
  const distance = (sphere.radius || 1) / Math.sin((camera.fov * Math.PI) / 360);
  // 3/4 view from the front; things hung on the ceiling are seen from slightly below the rest.
  const elevation = asset.mount === 'ceiling' ? 0.08 : asset.mount === 'wall' ? 0.15 : 0.45;
  const azimuth = asset.mount === 'wall' ? 0.45 : 0.65;
  camera.position
    .set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation))
    .multiplyScalar(distance)
    .add(sphere.center);
  camera.lookAt(sphere.center);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  scene.remove(model);
  return url;
}

export function getThumbnail(asset: Asset): Promise<string> {
  let result = cache.get(asset.id);
  if (!result) {
    result = queue.then(() => render(asset));
    cache.set(asset.id, result);
    // A failure (e.g. a missing blob) may be retried later and must not stall the queue.
    queue = result.catch(() => cache.delete(asset.id));
  }
  return result;
}
