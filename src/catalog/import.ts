/** Import a user's GLB/glTF: validate, measure, guess units, keep the blob in IndexedDB. */
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { get, set } from 'idb-keyval';
import dracoWasm from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url';
import dracoWrapper from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url';
import basisJs from 'three/examples/jsm/libs/basis/basis_transcoder.js?url';
import basisWasm from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url';
import type { Category, Dims, ImportedAsset, Mount, ProductSource } from './types';

export const MAX_BYTES = 100 * 1024 * 1024;

export type Unit = 'm' | 'cm' | 'mm' | 'in';
export const UNIT_SCALE: Record<Unit, number> = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254 };

const plausible = (metres: number) => metres >= 0.12 && metres <= 3.6;

/** glTF says metres, so that wins when believable; otherwise the unit giving the most furniture-like size. */
export function guessUnit(raw: Dims): { unit: Unit; suggestedDims: Dims; warnings: string[] } {
  const max = Math.max(...raw);
  const warnings: string[] = [];
  let unit: Unit = 'm';
  if (!plausible(max)) {
    const score = (u: Unit) => Math.abs(Math.log((max * UNIT_SCALE[u]) / 0.9));
    unit = (Object.keys(UNIT_SCALE) as Unit[]).sort((a, b) => score(a) - score(b))[0];
    warnings.push(`The file does not look like it is in metres; assuming ${unit}. Check the dimensions.`);
  }
  const suggestedDims = raw.map((v) => Math.max(0.001, v * UNIT_SCALE[unit])) as Dims;
  if (!plausible(Math.max(...suggestedDims))) warnings.push('The size is unusual for furniture. Check the dimensions.');
  return { unit, suggestedDims, warnings };
}

function parseContainer(buffer: ArrayBuffer): { asset?: { version?: string }; buffers?: { uri?: string }[]; images?: { uri?: string }[] } {
  const view = new DataView(buffer);
  let text: string;
  if (buffer.byteLength >= 20 && view.getUint32(0, true) === 0x46546c67) {
    text = new TextDecoder().decode(new Uint8Array(buffer, 20, Math.min(view.getUint32(12, true), buffer.byteLength - 20)));
  } else {
    text = new TextDecoder().decode(buffer);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('This is not a GLB or glTF model file.');
  }
}

let loader: GLTFLoader | undefined;
function gltfLoader(renderer?: THREE.WebGLRenderer): GLTFLoader {
  if (loader) return loader;
  loader = new GLTFLoader();
  loader.setDRACOLoader(new DRACOLoader().setDecoderPath({ js: dracoWrapper, wasm: dracoWasm }));
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (typeof document !== 'undefined') {
    // the transcoder takes a folder, so redirect its two files to the bundled URLs
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) =>
      url.endsWith('basis_transcoder.js') ? basisJs : url.endsWith('basis_transcoder.wasm') ? basisWasm : url);
    const ktx2 = new KTX2Loader(manager).setTranscoderPath('basis/');
    try {
      const r = renderer ?? new THREE.WebGLRenderer();
      ktx2.detectSupport(r);
      if (!renderer) { r.dispose(); r.forceContextLoss(); }
      loader.setKTX2Loader(ktx2);
    } catch {
      // no WebGL: KTX2 textures will report their own error
    }
  }
  return loader;
}

function toStandard(material: THREE.Material): THREE.Material {
  if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial) return material;
  const m = material as THREE.MeshBasicMaterial;
  return new THREE.MeshStandardMaterial({
    name: m.name, color: m.color ?? 0xffffff, map: m.map ?? null, alphaMap: m.alphaMap ?? null,
    transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side,
    vertexColors: m.vertexColors, roughness: 0.8,
  });
}

/** Bounds of the visible meshes, in the root's parent space. */
export function visibleBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry.getAttribute('position')) return;
    const own = o as THREE.SkinnedMesh | THREE.InstancedMesh;
    if ('isSkinnedMesh' in own || 'isInstancedMesh' in own) {
      own.computeBoundingBox();
      part.copy(own.boundingBox!);
    } else {
      mesh.geometry.computeBoundingBox();
      part.copy(mesh.geometry.boundingBox!);
    }
    box.union(part.applyMatrix4(mesh.matrixWorld));
  });
  return box;
}

async function parseModel(buffer: ArrayBuffer, renderer?: THREE.WebGLRenderer): Promise<THREE.Group> {
  const json = parseContainer(buffer);
  if (!json?.asset?.version) throw new Error('This is not a GLB or glTF model file.');
  const external = [...(json.buffers ?? []), ...(json.images ?? [])].some((b) => b.uri && !b.uri.startsWith('data:'));
  if (external) throw new Error('This .gltf refers to separate files. Export it as a single .glb instead.');
  let scene: THREE.Group | undefined;
  try {
    scene = (await gltfLoader(renderer).parseAsync(buffer, '')).scene;
  } catch (e) {
    throw new Error(`Could not read the model: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!scene || visibleBounds(scene).isEmpty()) throw new Error('The model contains no visible meshes.');
  const drop: THREE.Object3D[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals();
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(toStandard) : toStandard(mesh.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    } else if ((o as THREE.Line).isLine || (o as THREE.Points).isPoints || (o as THREE.Light).isLight) {
      drop.push(o);
    }
  });
  drop.forEach((o) => o.removeFromParent());
  return scene;
}

export interface ImportOptions {
  name?: string;
  category?: Category;
  mount?: Mount;
  /** Override the guess. */
  unit?: Unit;
  product?: ProductSource;
  /** Lets KTX2 textures pick a GPU format without creating a throwaway context. */
  renderer?: THREE.WebGLRenderer;
}

export interface ImportResult {
  /** Ready for store.addImported. */
  asset: ImportedAsset;
  rawSize: Dims;
  suggestedDims: Dims;
  unitGuess: Unit;
  warnings: string[];
}

export async function importModel(file: File, opts: ImportOptions = {}): Promise<ImportResult> {
  if (!/\.(glb|gltf)$/i.test(file.name)) throw new Error('Only .glb and .gltf model files can be imported.');
  if (file.size > MAX_BYTES) throw new Error('The model is over 100 MB. Reduce its textures or polygon count.');
  const scene = await parseModel(await file.arrayBuffer(), opts.renderer);
  const rawSize = visibleBounds(scene).getSize(new THREE.Vector3()).toArray() as Dims;
  const guess = guessUnit(rawSize);
  const unitGuess = opts.unit ?? guess.unit;
  const suggestedDims = opts.unit ? (rawSize.map((v) => Math.max(0.001, v * UNIT_SCALE[opts.unit!])) as Dims) : guess.suggestedDims;
  const key = crypto.randomUUID();
  const blobKey = `model:${key}`;
  await set(blobKey, file);
  const asset: ImportedAsset = {
    id: `imported-${key.slice(0, 8)}`,
    name: opts.name?.trim() || file.name.replace(/\.(glb|gltf)$/i, ''),
    category: opts.category ?? 'Imported',
    mount: opts.mount ?? 'floor',
    dims: suggestedDims,
    source: 'imported',
    blobKey,
    rawSize,
    product: opts.product,
  };
  if (asset.mount === 'wall') asset.mountHeight = 1.4;
  return { asset, rawSize, suggestedDims, unitGuess, warnings: opts.unit ? [] : guess.warnings };
}

/** Wrap a model so it sits in asset space at exactly `dims`. */
export function normalise(model: THREE.Object3D, dims: Dims, mount: Mount): THREE.Group {
  const bounds = visibleBounds(model);
  const size = bounds.getSize(new THREE.Vector3()).toArray();
  const ratios = dims.map((d, i) => (size[i] > 1e-9 ? d / size[i] : NaN));
  const finite = ratios.filter(Number.isFinite);
  const mean = finite.reduce((a, b) => a * b, 1) ** (1 / finite.length);
  const uniform = finite.every((r) => Math.abs(r / mean - 1) <= 0.02);
  const scale = ratios.map((r) => (uniform || !Number.isFinite(r) ? mean : r)) as Dims;
  const inner = new THREE.Group();
  inner.add(model);
  const c = bounds.getCenter(new THREE.Vector3());
  const origin = new THREE.Vector3(c.x, mount === 'ceiling' ? bounds.max.y : mount === 'wall' ? c.y : bounds.min.y, mount === 'wall' ? bounds.min.z : c.z);
  inner.position.copy(origin).negate();
  const scaled = new THREE.Group();
  scaled.scale.set(...scale);
  scaled.add(inner);
  const root = new THREE.Group();
  root.add(scaled);
  return root;
}

const templates = new Map<string, Promise<THREE.Group>>();

/** A fresh clone (geometry and materials shared) of the stored model, normalised to `asset.dims`. */
export async function loadImported(asset: ImportedAsset): Promise<THREE.Group> {
  let template = templates.get(asset.blobKey);
  if (!template) {
    template = (async () => {
      const blob = await get<Blob>(asset.blobKey);
      if (!blob) throw new Error(`The model file for "${asset.name}" is no longer stored. Import it again.`);
      return parseModel(await blob.arrayBuffer());
    })();
    templates.set(asset.blobKey, template);
    template.catch(() => templates.delete(asset.blobKey));
  }
  return normalise(cloneSkinned(await template), asset.dims, asset.mount);
}
