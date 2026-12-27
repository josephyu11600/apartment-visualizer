import * as THREE from 'three';
import { sceneRefs } from './refs';

/**
 * Stand-ins for the light bake. A probe sees the room through 16-pixel pictures, thousands of them, so each object is drawn
 * as one coarse, untextured mesh instead of dozens of detailed ones. Nobody ever sees these.
 */
const CELL = 0.06;
const FINE = new Set(['wall', 'floor', 'ceiling', 'opening']);
const material = new THREE.MeshLambertMaterial({ vertexColors: true });
const averages = new WeakMap<THREE.Texture, THREE.Color>();

/** Linear average of a colour map. */
function averageOf(map: THREE.Texture) {
  let color = averages.get(map);
  if (color) return color;
  color = new THREE.Color(1, 1, 1);
  const image = map.image as { data?: ArrayLike<number>; width: number; height: number } | CanvasImageSource | null;
  let data: ArrayLike<number> | undefined = image && 'data' in image ? image.data : undefined;
  if (!data && image && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const context = canvas.getContext('2d')!;
    try { context.drawImage(image as CanvasImageSource, 0, 0, 8, 8); data = context.getImageData(0, 0, 8, 8).data; } catch { /* Not drawable: stays white. */ }
  }
  if (data?.length) {
    const sum = [0, 0, 0], texel = new THREE.Color(), step = Math.max(1, Math.floor(data.length / 4 / 4096)) * 4;
    let n = 0;
    for (let i = 0; i < data.length; i += step, n++) {
      texel.setRGB(data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255, map.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace);
      sum[0]! += texel.r; sum[1]! += texel.g; sum[2]! += texel.b;
    }
    color.setRGB(sum[0]! / n, sum[1]! / n, sum[2]! / n);
  }
  averages.set(map, color);
  return color;
}

/** What the bake would see of a mesh; null for those that must stay as they are or don't count. */
function coarse(mesh: THREE.Mesh): 'replace' | 'keep' | 'skip' {
  if (mesh.userData.shadowOnly || mesh.userData.helper) return 'skip';
  const m = mesh.material as THREE.MeshStandardMaterial;
  if (Array.isArray(m) || mesh.userData.emitter || m.transparent || mesh.userData.glass || m.userData.glass) return 'keep';
  return m.emissive && m.emissiveIntensity > 0 && m.emissive.getHex() !== 0 ? 'keep' : 'replace';
}

export interface Proxy { mesh: THREE.Mesh; replaced: THREE.Mesh[]; signature: string }

/** Merges everything under `root`, snapping the detail of furniture and fixtures to a coarse grid. */
export function buildProxy(root: THREE.Object3D): { geometry: THREE.BufferGeometry; replaced: THREE.Mesh[] } {
  const position: number[] = [], normal: number[] = [], color: number[] = [], index: number[] = [], replaced: THREE.Mesh[] = [];
  const inverse = root.matrixWorld.clone().invert(), matrix = new THREE.Matrix4(), turn = new THREE.Matrix3();
  const p = new THREE.Vector3(), n = new THREE.Vector3(), tint = new THREE.Color();
  const visit = (o: THREE.Object3D, fine: boolean) => {
    const kind = o.userData.kind as string | undefined;
    if (kind) fine = FINE.has(kind);
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && coarse(mesh) === 'replace') {
      replaced.push(mesh);
      const m = mesh.material as THREE.MeshStandardMaterial, { attributes, index: source } = mesh.geometry;
      tint.copy(m.color ?? new THREE.Color(1, 1, 1));
      if (m.map) tint.multiply(averageOf(m.map));
      tint.multiplyScalar(1 - (m.metalness ?? 0));
      matrix.multiplyMatrices(inverse, mesh.matrixWorld);
      turn.getNormalMatrix(matrix);
      const at = attributes.position!, facing = attributes.normal, cells = new Map<number, number>();
      const remap = new Int32Array(at.count);
      for (let i = 0; i < at.count; i++) {
        p.fromBufferAttribute(at, i).applyMatrix4(matrix);
        if (facing) n.fromBufferAttribute(facing, i).applyMatrix3(turn).normalize(); else n.set(0, 1, 0);
        let id: number | undefined, key = 0;
        if (!fine) {
          const cell = (v: number) => Math.round(v / CELL) + 2048, side = (v: number) => Math.round(v) + 1;
          key = (((cell(p.x) * 4096 + cell(p.y)) * 4096 + cell(p.z)) * 3 + side(n.x)) * 9 + side(n.y) * 3 + side(n.z);
          id = cells.get(key);
          // Pushed out a little, or half of the snapped surface would sit in its own shadow.
          if (id === undefined) p.addScaledVector(n, CELL / 3);
        }
        if (id === undefined) {
          id = position.length / 3;
          position.push(p.x, p.y, p.z); normal.push(n.x, n.y, n.z); color.push(tint.r, tint.g, tint.b);
          if (!fine) cells.set(key, id);
        }
        remap[i] = id;
      }
      const count = source?.count ?? at.count, mirrored = matrix.determinant() < 0;
      for (let i = 0; i + 2 < count; i += 3) {
        const a = remap[source ? source.getX(i) : i]!, b = remap[source ? source.getX(i + 1) : i + 1]!, c = remap[source ? source.getX(i + 2) : i + 2]!;
        if (a === b || b === c || a === c) continue;
        if (mirrored) index.push(a, c, b); else index.push(a, b, c);
      }
    }
    for (const child of o.children) visit(child, fine);
  };
  visit(root, false);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  return { geometry, replaced };
}

/** Changes whenever the proxy would come out differently, apart from the whole object moving. */
function signatureOf(root: THREE.Object3D) {
  let s = '';
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) s += `${mesh.geometry.id}:${(mesh.material as THREE.Material).id};`;
    if (o.userData.dynamic) s += o.matrix.elements.map((v) => v.toFixed(3)).join();
  });
  return s;
}

export class BakeProxies {
  readonly group = new THREE.Group();
  private proxies = new Map<THREE.Object3D, Proxy>();

  constructor() { this.group.visible = false; this.group.name = 'bake proxies'; }

  /** Brings the stand-ins up to date with what is in the scene. */
  refresh() {
    const roots = [sceneRefs.shell, ...sceneRefs.items.values()].filter((r): r is THREE.Group => !!r);
    for (const [root, proxy] of this.proxies) if (!roots.includes(root as THREE.Group)) { this.drop(proxy); this.proxies.delete(root); }
    for (const root of roots) {
      root.updateWorldMatrix(true, true);
      const signature = signatureOf(root);
      let proxy = this.proxies.get(root);
      if (proxy?.signature !== signature) {
        if (proxy) this.drop(proxy);
        const { geometry, replaced } = buildProxy(root);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.raycast = () => {};
        this.group.add(mesh);
        this.proxies.set(root, (proxy = { mesh, replaced, signature }));
      }
      proxy.mesh.matrix.copy(root.matrixWorld);
      proxy.mesh.matrixWorldNeedsUpdate = true;
    }
  }

  /** Draws with the stand-ins in place of the real thing. */
  swap(fn: () => void) {
    const hidden: THREE.Mesh[] = [];
    for (const { replaced } of this.proxies.values()) for (const mesh of replaced) if (mesh.visible && !mesh.children.length) { mesh.visible = false; hidden.push(mesh); }
    this.group.visible = true;
    try { fn(); } finally { for (const mesh of hidden) mesh.visible = true; this.group.visible = false; }
  }

  private drop(proxy: Proxy) { proxy.mesh.removeFromParent(); proxy.mesh.geometry.dispose(); }
  dispose() { for (const p of this.proxies.values()) this.drop(p); this.proxies.clear(); this.group.removeFromParent(); }
}
