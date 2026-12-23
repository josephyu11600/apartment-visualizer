/** Pure three.js construction of the apartment shell. Plan [x, z] maps to world x/z; floor top is y = 0. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Apartment, Opening, Room, Vec2, Wall } from './schema.ts';
import type { MaterialLibrary } from '../materials/types.ts';

/**
 * Outsides and cut edges of walls. Only the dollhouse view shows them, in light no real surface there would get, so they are
 * drawn like the cut line of an architectural section: one even tone. The viewport sets its brightness (see Viewport.tsx).
 */
export const cutMaterial = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#a9a6a0', emissiveIntensity: 0.2, roughness: 1, envMapIntensity: 0 });
cutMaterial.name = 'cut';
const CASING = 0.07;
const CASING_PROUD = 0.015;
/** Casing of a window with `frameColor`: a thin trim in the frame colour. */
const SLIM_CASING = 0.02;
const BASEBOARD_DEPTH = 0.012;
const SLAB = 0.2;
const EPS = 1e-6;

// ---------------------------------------------------------------- plan maths

const add = (a: Vec2, b: Vec2, k = 1): Vec2 => [a[0] + b[0] * k, a[1] + b[1] * k];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const perp = (d: Vec2): Vec2 => [-d[1], d[0]];

export function polygonArea(polygon: readonly Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) sum += cross(polygon[i]!, polygon[(i + 1) % polygon.length]!);
  return Math.abs(sum) / 2;
}

export function pointInPolygon(x: number, z: number, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]!;
    const [xj, zj] = polygon[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** The smallest room containing the point, so a room nested in another wins. */
export function roomAt(apartment: Apartment, x: number, z: number): Room | undefined {
  let best: Room | undefined;
  for (const room of apartment.rooms) {
    if (!pointInPolygon(x, z, room.polygon)) continue;
    if (!best || polygonArea(room.polygon) < polygonArea(best.polygon)) best = room;
  }
  return best;
}

export interface ResolvedWall {
  thickness: number;
  height: number;
  length: number;
  /** Unit vector from start to end. */
  dir: Vec2;
  /** Unit normal on the left looking start→end. */
  normalLeft: Vec2;
  normalRight: Vec2;
}

export function resolveWall(wall: Wall, apartment: Apartment): ResolvedWall {
  const length = dist(wall.start, wall.end);
  const dir: Vec2 = length > EPS ? [(wall.end[0] - wall.start[0]) / length, (wall.end[1] - wall.start[1]) / length] : [1, 0];
  const normalLeft: Vec2 = [dir[1], 0 - dir[0]];
  const normalRight: Vec2 = [0 - dir[1], dir[0]];
  const thickness = wall.thickness ?? apartment.defaults.wallThickness;
  let height = wall.height;
  if (height === undefined) {
    // Reach the highest ceiling among the rooms this wall touches.
    let max = 0;
    for (let i = 1; i < 10; i++) {
      for (const n of [normalLeft, normalRight]) {
        const p = add(add(wall.start, dir, (length * i) / 10), n, thickness / 2 + 0.02);
        const room = roomAt(apartment, p[0], p[1]);
        if (room && !room.outdoor) max = Math.max(max, room.ceilingHeight ?? apartment.defaults.ceilingHeight);
      }
    }
    height = max || apartment.defaults.ceilingHeight;
  }
  return { thickness, height, length, dir, normalLeft, normalRight };
}

// ---------------------------------------------------------------- junctions

interface Footprint {
  wall: Wall;
  r: ResolvedWall;
  /** Corners: left/right at start (0) and end (1). */
  L: [Vec2, Vec2];
  R: [Vec2, Vec2];
  /** Extra points closing each end: mids0 runs R0→L0, mids1 runs L1→R1. */
  mids: [Vec2[], Vec2[]];
}
interface Notch { wall: number; side: 1 | -1; s0: number; s1: number }
interface End { wi: number; at: 0 | 1; p: Vec2; d: Vec2 }
interface Ray { o: Vec2; d: Vec2; t: number; end?: End }

/** Mitred wall outlines. `inflate` grows every wall, which yields the front line of trim at junctions. */
function footprints(apartment: Apartment, inflate: number): { feet: Footprint[]; notches: Notch[] } {
  const feet: Footprint[] = apartment.walls
    .map((wall) => ({ wall, r: resolveWall(wall, apartment) }))
    .filter((w) => w.r.length > 1e-4)
    .map((w) => ({ ...w, L: [w.wall.start, w.wall.end], R: [w.wall.start, w.wall.end], mids: [[], []] }));

  const clusters: End[][] = [];
  feet.forEach((f, wi) => {
    for (const at of [0, 1] as const) {
      const p = at === 0 ? f.wall.start : f.wall.end;
      const d: Vec2 = at === 0 ? f.r.dir : [-f.r.dir[0], -f.r.dir[1]];
      const found = clusters.find((c) => dist(c[0]!.p, p) < 0.005);
      if (found) found.push({ wi, at, p, d });
      else clusters.push([{ wi, at, p, d }]);
    }
  });

  const notches: Notch[] = [];
  const corner = (a: Ray, b: Ray): [Vec2, Vec2] => {
    const pa = add(a.o, perp(a.d), a.t / 2);
    const pb = add(b.o, perp(b.d), -b.t / 2);
    const den = cross(a.d, b.d);
    if (Math.abs(den) < 1e-4) return [pa, pb];
    const hit = add(pa, a.d, cross(sub(pb, pa), b.d) / den);
    return dist(hit, a.o) > Math.max(4 * Math.max(a.t, b.t), 0.5) ? [pa, pb] : [hit, hit];
  };
  const assign = (end: End, plusSide: boolean, point: Vec2) => {
    // At the start, +perp of the outgoing ray is the wall's right side; at the end it is the left.
    const f = feet[end.wi]!;
    const left = plusSide === (end.at === 1);
    (left ? f.L : f.R)[end.at] = point;
  };
  const solve = (rays: Ray[]) => {
    const sorted = [...rays].sort((a, b) => Math.atan2(a.d[1], a.d[0]) - Math.atan2(b.d[1], b.d[0]));
    sorted.forEach((a, i) => {
      const b = sorted[(i + 1) % sorted.length]!;
      const [pa, pb] = corner(a, b);
      if (a.end) assign(a.end, true, pa);
      if (b.end) assign(b.end, false, pb);
    });
  };
  const rayOf = (end: End): Ray => ({ o: end.p, d: end.d, t: feet[end.wi]!.r.thickness + 2 * inflate, end });
  const addMid = (end: End, point: Vec2) => {
    const f = feet[end.wi]!;
    const a = f.L[end.at];
    const b = f.R[end.at];
    const len = dist(a, b);
    if (len > EPS && Math.abs(cross(sub(b, a), sub(point, a))) / len < 1e-5) return;
    f.mids[end.at] = [point];
  };

  for (const cluster of clusters) {
    const p = cluster[0]!.p;
    const members = new Set(cluster.map((e) => e.wi));
    const hostIndex = feet.findIndex((f, i) => {
      if (members.has(i)) return false;
      const s = dot(sub(p, f.wall.start), f.r.dir);
      return s > 1e-3 && s < f.r.length - 1e-3 && Math.abs(dot(sub(p, f.wall.start), f.r.normalLeft)) <= f.r.thickness / 2 + 1e-3;
    });
    if (hostIndex < 0) {
      solve(cluster.map(rayOf));
      if (cluster.length > 1) for (const end of cluster) addMid(end, p);
      continue;
    }
    const host = feet[hostIndex]!;
    const q = add(host.wall.start, host.r.dir, dot(sub(p, host.wall.start), host.r.dir));
    const t = host.r.thickness + 2 * inflate;
    for (const side of [1, -1] as const) {
      const group = cluster.filter((e) => (dot(e.d, host.r.normalLeft) >= 0 ? 1 : -1) === side);
      if (!group.length) continue;
      solve([...group.map(rayOf), { o: q, d: host.r.dir, t }, { o: q, d: [-host.r.dir[0], -host.r.dir[1]], t }]);
      const face = add(q, host.r.normalLeft, (side * host.r.thickness) / 2);
      if (group.length > 1) for (const end of group) addMid(end, face);
      const s = group.flatMap((e) => {
        const f = feet[e.wi]!;
        return [f.L[e.at], f.R[e.at]].map((c) => dot(sub(c, host.wall.start), host.r.dir));
      });
      notches.push({ wall: hostIndex, side, s0: Math.min(...s), s1: Math.max(...s) });
    }
  }
  return { feet, notches };
}

export function apartmentBounds(apartment: Apartment): THREE.Box3 {
  const box = new THREE.Box3();
  for (const f of footprints(apartment, 0).feet) {
    for (const [x, z] of [...f.L, ...f.R]) {
      box.expandByPoint(new THREE.Vector3(x, 0, z));
      box.expandByPoint(new THREE.Vector3(x, f.r.height, z));
    }
  }
  for (const room of apartment.rooms) for (const [x, z] of room.polygon) box.expandByPoint(new THREE.Vector3(x, 0, z));
  return box;
}

// ---------------------------------------------------------------- mesh helpers

export function shadowed<T extends THREE.Mesh>(mesh: T): T {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function glassMesh(mesh: THREE.Mesh): THREE.Mesh {
  mesh.userData.glass = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/** Rewrites UVs as a box projection in metres. */
export function metricUVs<T extends THREE.BufferGeometry>(geometry: T): T {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const step = geometry.index ? 1 : 3;
  for (let i = 0; i < pos.count; i += step) {
    if (step === 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      n.subVectors(c, b).cross(a.sub(b));
    } else n.fromBufferAttribute(nor, i);
    const x = Math.abs(n.x);
    const y = Math.abs(n.y);
    const z = Math.abs(n.z);
    for (let k = i; k < i + step; k++) {
      const u = x >= y && x >= z ? pos.getZ(k) : pos.getX(k);
      const v = y > x && y >= z ? pos.getZ(k) : pos.getY(k);
      uv[k * 2] = u;
      uv[k * 2 + 1] = v;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** A box of exact outer size centred on (x, y, z), with rounded edges when `radius` > 0. */
export function boxMesh(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number, radius = 0.003): THREE.Mesh {
  const r = Math.min(radius, w / 2.5, h / 2.5, d / 2.5);
  const geometry = r > 0.0005 ? new RoundedBoxGeometry(w, h, d, radius > 0.008 ? 3 : 1, r) : new THREE.BoxGeometry(w, h, d);
  const mesh = shadowed(new THREE.Mesh(metricUVs(geometry), material));
  mesh.position.set(x, y, z);
  return mesh;
}

type P3 = [number, number, number];

/** Collects flat quads/triangles into one mesh per material, fixing winding from the wanted normal. */
class Mesher {
  private buckets = new Map<THREE.Material, { p: number[]; n: number[]; uv: number[] }>();

  tri(material: THREE.Material, pts: [P3, P3, P3], uvs: [Vec2, Vec2, Vec2], normal: P3) {
    const [a, b, c] = pts.map((p) => new THREE.Vector3(...p)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const face = b.sub(a).cross(c.sub(a));
    if (face.lengthSq() < 1e-14) return;
    const order = face.x * normal[0] + face.y * normal[1] + face.z * normal[2] >= 0 ? [0, 1, 2] : [0, 2, 1];
    let bucket = this.buckets.get(material);
    if (!bucket) this.buckets.set(material, (bucket = { p: [], n: [], uv: [] }));
    for (const i of order) {
      bucket.p.push(...pts[i]!);
      bucket.n.push(...normal);
      bucket.uv.push(...uvs[i]!);
    }
  }

  quad(material: THREE.Material, p: [P3, P3, P3, P3], uv: [Vec2, Vec2, Vec2, Vec2], normal: P3) {
    this.tri(material, [p[0], p[1], p[2]], [uv[0], uv[1], uv[2]], normal);
    this.tri(material, [p[0], p[2], p[3]], [uv[0], uv[2], uv[3]], normal);
  }

  /** Vertical face over the plan segment a→b between heights y0 and y1; u runs from ua to ub. */
  wall(material: THREE.Material, a: Vec2, b: Vec2, y0: number, y1: number, normal: Vec2, ua: number, ub: number) {
    this.quad(
      material,
      [[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]],
      [[ua, y0], [ub, y0], [ub, y1], [ua, y1]],
      [normal[0], 0, normal[1]],
    );
  }

  /** Horizontal polygon at height y. */
  cap(material: THREE.Material, polygon: Vec2[], y: number, up: boolean, uv: (p: Vec2) => Vec2 = (p) => p) {
    const points = polygon.map(([x, z]) => new THREE.Vector2(x, z));
    for (const ids of THREE.ShapeUtils.triangulateShape(points, [])) {
      const t = ids.map((i) => polygon[i]!) as [Vec2, Vec2, Vec2];
      this.tri(material, t.map(([x, z]) => [x, y, z]) as [P3, P3, P3], t.map(uv) as [Vec2, Vec2, Vec2], [0, up ? 1 : -1, 0]);
    }
  }

  /** Closed or open vertical sides of a polygon, facing outwards. */
  sides(material: THREE.Material | ((a: Vec2, b: Vec2, normal: Vec2) => THREE.Material), polygon: Vec2[], y0: number, y1: number, skip?: (i: number) => boolean) {
    let area = 0;
    polygon.forEach((p, i) => (area += cross(p, polygon[(i + 1) % polygon.length]!)));
    const sign = area >= 0 ? 1 : -1;
    polygon.forEach((a, i) => {
      if (skip?.(i)) return;
      const b = polygon[(i + 1) % polygon.length]!;
      const len = dist(a, b);
      if (len < EPS) return;
      const normal: Vec2 = [(sign * (b[1] - a[1])) / len, (-sign * (b[0] - a[0])) / len];
      this.wall(typeof material === 'function' ? material(a, b, normal) : material, a, b, y0, y1, normal, 0, len);
    });
  }

  addTo(group: THREE.Object3D, userData: Record<string, unknown> = {}) {
    for (const [material, b] of this.buckets) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      const mesh = shadowed(new THREE.Mesh(geometry, material));
      Object.assign(mesh.userData, userData);
      group.add(mesh);
    }
  }
}

// ---------------------------------------------------------------- walls

/** Width of the flat trim around an opening. Sliding doors and plain openings have bare drywall returns. */
function casingOf(o: Opening): number {
  if (o.type === 'opening' || (o.type === 'door' && o.style === 'sliding')) return 0;
  return o.type === 'window' && o.frameColor ? SLIM_CASING : CASING;
}

interface Ctx {
  apartment: Apartment;
  paint: (color: string) => THREE.MeshPhysicalMaterial;
  /** Satin lacquer / powder coat, for dark frames and hardware. */
  satin: (color: string) => THREE.MeshPhysicalMaterial;
  trim: THREE.MeshPhysicalMaterial;
  metal: THREE.MeshPhysicalMaterial;
  glass: THREE.MeshPhysicalMaterial;
  library: MaterialLibrary;
}

/** Distances along the line `origin + s·dir` where it crosses any room boundary. */
function roomCrossings(apartment: Apartment, origin: Vec2, dir: Vec2): number[] {
  const out: number[] = [];
  for (const room of apartment.rooms) {
    room.polygon.forEach((a, i) => {
      const edge = sub(room.polygon[(i + 1) % room.polygon.length]!, a);
      const den = cross(dir, edge);
      if (Math.abs(den) < EPS) return;
      const u = cross(sub(a, origin), dir) / den;
      if (u >= -EPS && u <= 1 + EPS) out.push(cross(sub(a, origin), edge) / den);
    });
  }
  return out;
}

function breakpoints(s0: number, s1: number, inner: number[]): number[] {
  const all = [s0, ...inner.filter((s) => s > s0 + 1e-4 && s < s1 - 1e-4), s1].sort((a, b) => a - b);
  return all.filter((s, i) => i === 0 || s - all[i - 1]! > 1e-4);
}

interface Cut { face: [number, number]; front: [number, number] }
type Span = [[number, number], [number, number]]; // [face, front] at each end

function subtract(spans: Span[], cut: Cut): Span[] {
  return spans.flatMap(([a, b]): Span[] => {
    if (cut.face[1] <= a[0] + EPS || cut.face[0] >= b[0] - EPS) return [[a, b]];
    const out: Span[] = [];
    if (cut.face[0] > a[0] + 1e-4) out.push([a, [cut.face[0], cut.front[0]]]);
    if (cut.face[1] < b[0] - 1e-4) out.push([[cut.face[1], cut.front[1]], b]);
    return out;
  });
}

export function buildWalls(apartment: Apartment, library: MaterialLibrary): THREE.Group {
  const cache = new Map<string, THREE.MeshPhysicalMaterial>();
  const paint = (color: string) => cache.get(color) ?? cache.set(color, library.surface('paint', color)).get(color)!;
  const satins = new Map<string, THREE.MeshPhysicalMaterial>();
  const satin = (color: string) =>
    satins.get(color) ?? satins.set(color, new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0.15 })).get(color)!;
  const ctx: Ctx = {
    apartment,
    library,
    paint,
    satin,
    trim: paint(apartment.defaults.trimColor),
    metal: library.surface('metal', '#b9bcbf'),
    glass: library.surface('glass'),
  };
  const root = new THREE.Group();
  root.name = 'walls';
  const base = footprints(apartment, 0);
  const front = footprints(apartment, BASEBOARD_DEPTH);

  base.feet.forEach((foot, index) => {
    const { wall, r } = foot;
    const { thickness: t, height: H, dir, normalLeft } = r;
    const group = new THREE.Group();
    group.name = wall.id;
    const mid = add(wall.start, dir, r.length / 2);
    group.userData = { kind: 'wall', wallId: wall.id, normalLeft: [...normalLeft], midpoint: mid };
    const mesher = new Mesher();
    const own = wall.material ? library.surface(wall.material, wall.color) : wall.color ? paint(wall.color) : undefined;
    const at = (s: number, n: number): Vec2 => add(add(wall.start, dir, s), normalLeft, n);
    const along = (p: Vec2) => dot(sub(p, wall.start), dir);
    const roomBeside = (s: number, side: number) => {
      const p = at(s, side * (t / 2 + 0.02));
      return roomAt(apartment, p[0], p[1]);
    };
    const faceMaterial = (room: Room | undefined) => {
      if (own) return own;
      if (room && !room.outdoor) return paint(room.wallColor ?? apartment.defaults.wallColor);
      return cutMaterial;
    };

    const lo = Math.max(along(foot.L[0]), along(foot.R[0]));
    const hi = Math.min(along(foot.L[1]), along(foot.R[1]));
    const holes = wall.openings
      .map((o) => ({ o, s0: Math.max(o.offset, lo), s1: Math.min(o.offset + o.width, hi), y0: o.sill, y1: Math.min(o.sill + o.height, H) }))
      .filter((h) => h.s1 - h.s0 > 1e-3 && h.y1 - h.y0 > 1e-3);
    const edges = holes.flatMap((h) => [h.s0, h.s1]);

    for (const side of [1, -1] as const) {
      const corners = side === 1 ? foot.L : foot.R;
      const s0 = along(corners[0]);
      const s1 = along(corners[1]);
      const normal: Vec2 = [normalLeft[0] * side, normalLeft[1] * side];
      const crossings = roomCrossings(apartment, at(0, side * (t / 2 + 0.02)), dir);
      const stops = breakpoints(s0, s1, [...edges, ...crossings]);
      for (let i = 0; i + 1 < stops.length; i++) {
        const a = stops[i]!;
        const b = stops[i + 1]!;
        const m = (a + b) / 2;
        const material = faceMaterial(roomBeside(m, side));
        let y = 0;
        for (const h of holes.filter((h) => h.s0 < m && h.s1 > m).sort((p, q) => p.y0 - q.y0)) {
          if (h.y0 > y + EPS) mesher.wall(material, at(a, (side * t) / 2), at(b, (side * t) / 2), y, h.y0, normal, side * a, side * b);
          y = Math.max(y, h.y1);
        }
        if (H > y + EPS) mesher.wall(material, at(a, (side * t) / 2), at(b, (side * t) / 2), y, H, normal, side * a, side * b);
      }

      // Baseboard along the indoor parts of this face.
      const bh = apartment.defaults.baseboardHeight;
      if (bh <= 0) continue;
      const inflated = front.feet[index]!;
      const fc = side === 1 ? inflated.L : inflated.R;
      let spans: Span[] = [[[s0, along(fc[0])], [s1, along(fc[1])]]];
      for (const h of holes) {
        if (h.y0 >= bh) continue;
        const pad = casingOf(h.o);
        const cut: [number, number] = [h.s0 - pad, h.s1 + pad];
        spans = subtract(spans, { face: cut, front: cut });
      }
      base.notches.forEach((notch, k) => {
        if (notch.wall !== index || notch.side !== side) return;
        const f = front.notches[k]!;
        spans = subtract(spans, { face: [notch.s0, notch.s1], front: [f.s0, f.s1] });
      });
      for (const [a, b] of spans) {
        const parts = breakpoints(a[0], b[0], crossings);
        for (let i = 0; i + 1 < parts.length; i++) {
          const room = roomBeside((parts[i]! + parts[i + 1]!) / 2, side);
          if (!room || room.outdoor) continue;
          const pa: [number, number] = i === 0 ? a : [parts[i]!, parts[i]!];
          const pb: [number, number] = i + 2 === parts.length ? b : [parts[i + 1]!, parts[i + 1]!];
          const quad = [at(pa[0], (side * t) / 2), at(pb[0], (side * t) / 2), at(pb[1], side * (t / 2 + BASEBOARD_DEPTH)), at(pa[1], side * (t / 2 + BASEBOARD_DEPTH))];
          mesher.cap(ctx.trim, quad, bh, true);
          mesher.sides(ctx.trim, quad, 0, bh, (e) => e === 0);
        }
      }
    }

    // Reveals: jambs, sill and head.
    for (const h of holes) {
      const side = roomBeside((h.s0 + h.s1) / 2, 1) ? 1 : -1;
      const material = h.o.type === 'window' && h.o.frameColor ? satin(h.o.frameColor) : faceMaterial(roomBeside((h.s0 + h.s1) / 2, side));
      mesher.wall(material, at(h.s0, -t / 2), at(h.s0, t / 2), h.y0, h.y1, dir, -t / 2, t / 2);
      mesher.wall(material, at(h.s1, -t / 2), at(h.s1, t / 2), h.y0, h.y1, [-dir[0], -dir[1]], -t / 2, t / 2);
      const rect = [at(h.s0, -t / 2), at(h.s1, -t / 2), at(h.s1, t / 2), at(h.s0, t / 2)];
      const uv = (p: Vec2): Vec2 => [along(p), dot(sub(p, wall.start), normalLeft)];
      // A floor-level threshold sits 1 mm low so it never fights with the floor slabs.
      if (h.y0 > 0) mesher.cap(material, rect, h.y0, true, uv);
      else mesher.cap(ctx.trim, rect, -0.001, true, uv);
      if (h.y1 < H - EPS) mesher.cap(material, rect, h.y1, false, uv);
      group.add(buildOpening(ctx, foot, h.o, H, roomBeside, at));
    }

    // Ends and top.
    const outline = [foot.L[0], foot.L[1], ...foot.mids[1], foot.R[1], foot.R[0], ...foot.mids[0]];
    const sideEdges = new Set([0, 2 + foot.mids[1].length]);
    mesher.sides(
      (a, b, n) => {
        const p: Vec2 = [(a[0] + b[0]) / 2 + n[0] * 0.02, (a[1] + b[1]) / 2 + n[1] * 0.02];
        // Ends that butt against another wall are cut faces: visible only while that wall is hidden.
        const buried = apartment.walls.some((other) => {
          if (other === wall) return false;
          const o = resolveWall(other, apartment);
          const d = sub(p, other.start), u = dot(d, o.dir);
          return u > -o.thickness / 2 && u < o.length + o.thickness / 2 && Math.abs(cross(d, o.dir)) < o.thickness / 2;
        });
        return buried ? cutMaterial : faceMaterial(roomAt(apartment, p[0], p[1]));
      },
      outline,
      0,
      H,
      (i) => sideEdges.has(i),
    );
    mesher.cap(cutMaterial, outline, H, true);
    mesher.addTo(group);
    root.add(group);
  });
  return root;
}

// ---------------------------------------------------------------- doors and windows

/**
 * Trim and joinery for one opening. The group sits on the wall's start point with local x running
 * along the wall (so x = distance from start), y up, and +z towards the wall's RIGHT side.
 */
function buildOpening(
  ctx: Ctx,
  foot: Footprint,
  o: Opening,
  H: number,
  roomBeside: (s: number, side: number) => Room | undefined,
  at: (s: number, n: number) => Vec2,
): THREE.Group {
  const { wall, r } = foot;
  const t = r.thickness;
  const group = new THREE.Group();
  group.name = o.id;
  group.userData = { kind: 'opening', openingId: o.id, openingType: o.type, wallId: wall.id };
  group.position.set(wall.start[0], 0, wall.start[1]);
  group.rotation.y = Math.atan2(-r.dir[1], r.dir[0]);
  if (o.type === 'opening') return group;

  const o0 = o.offset;
  const o1 = o.offset + o.width;
  const y0 = o.sill;
  const y1 = Math.min(o.sill + o.height, H);
  const centre = (o0 + o1) / 2;
  const indoor = (side: number) => {
    const room = roomBeside(centre, side);
    return !!room && !room.outdoor;
  };
  /** Local z sign of the interior side: +1 is the wall's right. */
  const iz = indoor(-1) || !indoor(1) ? 1 : -1;

  const box = (x0: number, x1: number, ya: number, yb: number, za: number, zb: number, material: THREE.Material, parent: THREE.Object3D = group, radius = 0.003) => {
    if (x1 - x0 < 1e-4 || yb - ya < 1e-4 || Math.abs(zb - za) < 1e-4) return undefined;
    const mesh = boxMesh(x1 - x0, yb - ya, Math.abs(zb - za), material, (x0 + x1) / 2, (ya + yb) / 2, (za + zb) / 2, radius);
    parent.add(mesh);
    return mesh;
  };

  // Casing on both faces, clipped to the face between its corners.
  const casing = casingOf(o);
  const framed = o.type === 'window' && !!o.frameColor;
  const casingMaterial = framed ? ctx.satin(o.frameColor!) : ctx.trim;
  const proud = framed ? 0.006 : CASING_PROUD;
  for (const side of [1, -1] as const) {
    if (casing <= 0) break;
    const corners = side === 1 ? foot.L : foot.R;
    const lo = dot(sub(corners[0], at(0, 0)), r.dir);
    const hi = dot(sub(corners[1], at(0, 0)), r.dir);
    const z = -side * (t / 2);
    const zz = -side * (t / 2 + proud);
    const interiorWindow = o.type === 'window' && -side === iz;
    const bottom = interiorWindow ? y0 + 0.025 : y0;
    const top = Math.min(y1 + casing, H - 0.001);
    const x0 = Math.max(o0 - casing, lo);
    const x1 = Math.min(o1 + casing, hi);
    box(x0, o0, bottom, y1, z, zz, casingMaterial);
    box(o1, x1, bottom, y1, z, zz, casingMaterial);
    box(x0, x1, y1, top, z, zz, casingMaterial);
    if (o.type === 'window' && !interiorWindow && y0 >= casing) box(x0, x1, y0 - casing, y0, z, zz, casingMaterial);
  }

  if (o.type === 'window') {
    const material = o.frameColor ? ctx.satin(o.frameColor) : ctx.trim;
    const fw = 0.045;
    const depth = Math.min(0.07, t);
    const zf = -iz * Math.max(t / 2 - 0.055, 0);
    const za = zf - depth / 2;
    const zb = zf + depth / 2;
    box(o0, o1, y0, y0 + fw, za, zb, material);
    box(o0, o1, y1 - fw, y1, za, zb, material);
    const ratios = o.paneWidths?.length ? o.paneWidths : Array.from({ length: o.panes }, () => 1);
    const total = ratios.reduce((a, b) => a + b, 0);
    const clear = o.width - fw * (ratios.length + 1);
    const low = y0 + fw;
    const high = y1 - fw;
    let x = o0;
    box(x, x + fw, low, high, za, zb, material);
    ratios.forEach((ratio, i) => {
      const a = x + fw;
      const b = a + (clear * ratio) / total;
      x = b;
      box(b, b + fw, low, high, za, zb, material);
      const bar = 0.045;
      const splits = [...(o.paneSplits?.[i] ?? [])]
        .sort((p, q) => p - q)
        .map((s) => low + s * (high - low))
        .filter((y) => y - low > bar && high - y > bar);
      let bottom = low;
      [...splits, high].forEach((edge, k) => {
        const last = k === splits.length;
        const top = last ? high : edge - bar / 2;
        if (!last) box(a, b, edge - bar / 2, edge + bar / 2, za, zb, material);
        let [ga, gb, gy0, gy1] = [a, b, bottom, top];
        // The lowest light of a split pane is an awning sash: its own frame, standing a little proud, and a handle.
        if (k === 0 && splits.length && top - bottom > 0.15 && b - a > 0.15) {
          const s = 0.035;
          const sa = zf - (depth / 2 + 0.008) * (iz < 0 ? 1 : 0.6);
          const sb = zf + (depth / 2 + 0.008) * (iz > 0 ? 1 : 0.6);
          box(a, a + s, bottom, top, sa, sb, material);
          box(b - s, b, bottom, top, sa, sb, material);
          box(a + s, b - s, bottom, bottom + s, sa, sb, material);
          box(a + s, b - s, top - s, top, sa, sb, material);
          [ga, gb, gy0, gy1] = [a + s, b - s, bottom + s, top - s];
          const face = iz > 0 ? sb : sa;
          const mid = (a + b) / 2;
          box(mid - 0.012, mid + 0.012, bottom + 0.008, bottom + 0.03, face, face + iz * 0.022, material);
          box(mid - 0.01, mid + 0.09, bottom + 0.01, bottom + 0.028, face + iz * 0.022, face + iz * 0.036, material, group, 0.006);
        }
        const glass = box(ga, gb, gy0, gy1, zf - 0.003, zf + 0.003, ctx.glass, group, 0);
        if (glass) glassMesh(glass);
        bottom = edge + bar / 2;
      });
    });
    // Interior sill board: inside the reveal, plus a nosing (with ears, for painted trim) beyond the face.
    const face = (iz * t) / 2;
    const inner = zf + (iz * depth) / 2;
    const ears = framed ? SLIM_CASING : CASING;
    if ((face - inner) * iz > 1e-3) box(o0, o1, y0, y0 + 0.025, inner, face, casingMaterial);
    box(o0 - ears, o1 + ears, y0, y0 + 0.025, face, face + iz * (framed ? 0.012 : 0.03), casingMaterial);
  } else if (o.type === 'glass-door') {
    const material = ctx.library.surface('metal', o.frameColor ?? '#3a3d40');
    const fw = 0.035;
    box(o0, o0 + fw, y0, y1, -0.045, 0.045, material);
    box(o1 - fw, o1, y0, y1, -0.045, 0.045, material);
    box(o0 + fw, o1 - fw, y1 - fw, y1, -0.045, 0.045, material);
    box(o0 + fw, o1 - fw, y0, y0 + 0.012, -0.045, 0.045, material);
    const stile = 0.045;
    const overlap = o.panes > 1 ? stile : 0;
    const width = (o.width - 2 * fw + overlap * (o.panes - 1)) / o.panes;
    for (let i = 0; i < o.panes; i++) {
      const x0 = o0 + fw + i * (width - overlap);
      const x1 = x0 + width;
      const z = o.panes > 1 ? (i % 2 ? 0.02 : -0.02) : 0;
      const bottom = y0 + 0.014;
      const top = y1 - fw - 0.002;
      const part = (a: number, b: number, c: number, d: number) => box(a, b, c, d, z - 0.018, z + 0.018, material);
      part(x0, x0 + stile, bottom, top);
      part(x1 - stile, x1, bottom, top);
      part(x0 + stile, x1 - stile, bottom, bottom + 0.07);
      part(x0 + stile, x1 - stile, top - stile, top);
      const glass = box(x0 + stile, x1 - stile, bottom + 0.07, top - stile, z - 0.004, z + 0.004, ctx.glass, group, 0);
      if (glass) glassMesh(glass);
    }
  } else if (o.style === 'sliding') {
    buildSlidingDoor(ctx, group, o, t, y1);
  } else {
    buildDoorLeaf(ctx, group, o, t, y1, iz, wall.exterior || t >= 0.15);
  }
  return group;
}

/** A turned part (rose, neck, pull) lying along local z. */
function disc(radius: number, length: number, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = shadowed(new THREE.Mesh(metricUVs(new THREE.CylinderGeometry(radius, radius, length, 32)), material));
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  return mesh;
}

/**
 * A moving door leaf is left out of static merging, so its parts hang from an inner group that is merged on
 * its own (it counts as part of the opening for picking).
 */
function leafBody(leaf: THREE.Group, opening: THREE.Group): THREE.Group {
  const body = new THREE.Group();
  body.userData = { ...opening.userData };
  body.name = leaf.name;
  leaf.add(body);
  return body;
}

/** Bypass leaves on two tracks under a header fascia. `slideOpen` stacks them at the hinge-side jamb. */
function buildSlidingDoor(ctx: Ctx, group: THREE.Group, o: Opening, t: number, y1: number) {
  const material = ctx.paint(o.color ?? o.frameColor ?? ctx.apartment.defaults.trimColor);
  const track = ctx.satin('#c9cacb');
  const pull = ctx.satin('#141415');
  const count = Math.max(2, o.panes);
  const overlap = 0.035;
  const width = (o.width - 0.008 + overlap * (count - 1)) / count;
  const thick = Math.min(0.03, (t - 0.03) / count);
  const step = thick + 0.006;
  const first = o.offset + 0.004;
  const last = o.offset + o.width - 0.004 - width;
  const stack = o.hinge === 'start' ? first : last;
  const fascia = 0.065;
  const bottom = o.sill + 0.008;
  const top = y1 - 0.02;
  for (let i = 0; i < count; i++) {
    const closed = first + i * (width - overlap);
    const x0 = closed + (stack - closed) * o.slideOpen;
    const z = (i - (count - 1) / 2) * step;
    const leaf = new THREE.Group();
    leaf.name = 'sliding-leaf';
    // Moved by walk mode; `centre` is where this leaf sits along the wall.
    leaf.userData = { dynamic: true, leaf: o.id, centre: x0 + width / 2 };
    const body = leafBody(leaf, group);
    body.add(boxMesh(width, top - bottom, thick, material, x0 + width / 2, (top + bottom) / 2, z, 0.002));
    // The leaf that stays at the stack side is pulled from its jamb edge, the others from their leading edge.
    const rank = o.hinge === 'start' ? i : count - 1 - i;
    const toStack = o.hinge === 'start' ? -1 : 1;
    const px = x0 + width / 2 + (rank === 0 ? toStack : -toStack) * (width / 2 - 0.06);
    const py = Math.min(o.sill + 0.95, top - 0.2);
    for (const face of [-1, 1]) {
      const zf = z + face * (thick / 2);
      const ring = shadowed(new THREE.Mesh(metricUVs(new THREE.TorusGeometry(0.024, 0.004, 10, 32)), pull));
      ring.position.set(px, py, zf);
      body.add(ring, disc(0.022, 0.001, pull, px, py, zf + face * 0.0006));
    }
    group.add(leaf);
  }
  const o0 = o.offset;
  const o1 = o.offset + o.width;
  const half = Math.min(t / 2 - 0.002, (count * step) / 2 + 0.014);
  // top track with a fascia on each face, and a small floor guide
  group.add(boxMesh(o.width, 0.014, 2 * half, track, (o0 + o1) / 2, y1 - 0.007, 0, 0.001));
  for (const face of [-1, 1]) group.add(boxMesh(o.width, fascia, 0.008, track, (o0 + o1) / 2, y1 - fascia / 2, face * (half - 0.004), 0.002));
  group.add(boxMesh(0.04, 0.007, count * step, track, first + width - overlap / 2, o.sill + 0.0035, 0, 0.001));
}

/** Sloped band between two concentric rectangles in the x/y plane, at depths z0 (outer) and z1 (inner). */
function bevelFrame(a: [number, number, number, number], z0: number, inset: number, z1: number): THREE.BufferGeometry {
  const [x0, x1, y0, y1] = a;
  const outer: P3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]];
  const inner: P3[] = [[x0 + inset, y0 + inset, z1], [x1 - inset, y0 + inset, z1], [x1 - inset, y1 - inset, z1], [x0 + inset, y1 - inset, z1]];
  const points: number[] = [];
  // Wound to face +z when z1 is judged from the +z side; mirrored for the -z face.
  const flip = z0 < 0 || z1 < 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const quad = [outer[i]!, outer[j]!, inner[j]!, outer[i]!, inner[j]!, inner[i]!];
    if (flip) points.push(...quad[0]!, ...quad[2]!, ...quad[1]!, ...quad[3]!, ...quad[5]!, ...quad[4]!);
    else for (const p of quad) points.push(...p);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return metricUVs(geometry);
}

function buildDoorLeaf(ctx: Ctx, group: THREE.Group, o: Opening, t: number, y1: number, iz: number, heavy: boolean) {
  const material = ctx.paint(o.color ?? o.frameColor ?? ctx.apartment.defaults.trimColor);
  const swing = o.swing === 'left' ? 1 : -1; // wall-left is local -z
  const dirX = o.hinge === 'start' ? 1 : -1;
  const entry = o.style === 'flat' && heavy;
  const thick = entry ? 0.045 : 0.04;
  const width = o.width - 0.008;
  const bottom = o.sill + 0.006;
  const top = y1 - 0.004;
  const leaf = new THREE.Group();
  leaf.name = 'door-leaf';
  leaf.position.set(o.hinge === 'start' ? o.offset + 0.004 : o.offset + o.width - 0.004, 0, -swing * (t / 2));
  leaf.rotation.y = THREE.MathUtils.degToRad(o.openAngle) * swing * dirX;
  // Swung by walk mode about this group's origin, the hinge; `swing` is the sign of an opening rotation.
  leaf.userData = { dynamic: true, leaf: o.id, openAngle: o.openAngle, swing: swing * dirX };
  group.add(leaf);
  const body = leafBody(leaf, group);
  const zc = swing * (thick / 2);
  /** u runs from the hinge edge to the free edge. */
  const part = (u0: number, u1: number, ya: number, yb: number, depth = thick, mat: THREE.Material = material) => {
    const mesh = boxMesh(u1 - u0, yb - ya, depth, mat, (dirX * (u0 + u1)) / 2, (ya + yb) / 2, zc, 0.002);
    body.add(mesh);
    return mesh;
  };

  if (o.style === 'flat') part(0, width, bottom, top);
  else if (o.style === 'louver') {
    const stile = Math.min(0.085, width * 0.18);
    const low = bottom + 0.16;
    const high = top - 0.09;
    part(0, stile, bottom, top);
    part(width - stile, width, bottom, top);
    part(stile, width - stile, bottom, low);
    part(stile, width - stile, high, top);
    // 45° slats that overlap one another, so the door cannot be seen through head-on
    const slats = Math.max(1, Math.round((high - low) / 0.032));
    const pitch = (high - low) / slats;
    for (let i = 0; i < slats; i++) {
      const slat = boxMesh(width - 2 * stile, 0.007, 0.043, material, (dirX * width) / 2, low + (i + 0.5) * pitch, zc, 0.0015);
      slat.rotation.x = swing * (Math.PI / 4);
      body.add(slat);
    }
  } else {
    const stile = Math.min(0.115, width * 0.17);
    const lock = bottom + 0.96;
    part(0, stile, bottom, top);
    part(width - stile, width, bottom, top);
    part(stile, width - stile, bottom, bottom + 0.2);
    part(stile, width - stile, lock - 0.08, lock + 0.08);
    part(stile, width - stile, top - 0.11, top);
    for (const [ya, yb] of [[bottom + 0.2, lock - 0.08], [lock + 0.08, top - 0.11]] as const) {
      if (yb - ya < 0.12 || width - 2 * stile < 0.12) {
        part(stile, width - stile, ya, yb);
        continue;
      }
      const web = thick * 0.3;
      part(stile, width - stile, ya, yb, web);
      const x = [dirX * stile, dirX * (width - stile)].sort((a, b) => a - b) as [number, number];
      const hole: [number, number, number, number] = [x[0], x[1], ya, yb];
      const shrink = (d: number): [number, number, number, number] => [hole[0] + d, hole[1] - d, hole[2] + d, hole[3] - d];
      for (const face of [1, -1]) {
        // depths measured from the leaf's mid plane
        const surface = (face * thick) / 2;
        const floor = (face * web) / 2;
        const raised = face * (thick / 2 - 0.004);
        const add = (geometry: THREE.BufferGeometry) => {
          const mesh = shadowed(new THREE.Mesh(geometry, material));
          mesh.position.z = zc;
          body.add(mesh);
        };
        add(bevelFrame(hole, surface, 0.022, floor));
        add(bevelFrame(shrink(0.04), floor, 0.022, raised));
        const [a, b, c, d] = shrink(0.062);
        const field = shadowed(new THREE.Mesh(metricUVs(new THREE.PlaneGeometry(b - a, d - c)), material));
        field.position.set((a + b) / 2, (c + d) / 2, zc + raised);
        if (face < 0) field.rotation.y = Math.PI;
        body.add(field);
      }
    }
  }

  // Stops on the jambs and head, behind the closed leaf, so the fitting gap does not leak daylight.
  const za = swing * (thick - t / 2);
  const zb = za + swing * 0.012;
  const stop = (x0: number, x1: number, ya: number, yb: number) =>
    group.add(boxMesh(x1 - x0, yb - ya, Math.abs(zb - za), ctx.trim, (x0 + x1) / 2, (ya + yb) / 2, (za + zb) / 2, 0.001));
  if (t > thick + 0.014) {
    stop(o.offset, o.offset + 0.014, o.sill, y1);
    stop(o.offset + o.width - 0.014, o.offset + o.width, o.sill, y1);
    stop(o.offset + 0.014, o.offset + o.width - 0.014, y1 - 0.014, y1);
  }

  const black = o.style !== 'panel';
  const hardware = black ? ctx.satin('#161617') : ctx.metal;
  const hy = Math.min(bottom + 1.0, top - 0.2);
  const hx = dirX * (width - 0.065);
  const bar = 0.0095;
  const length = 0.115;
  for (const face of [1, -1]) {
    const z = zc + face * (thick / 2);
    const out = z + face * 0.052;
    body.add(disc(0.031, 0.009, hardware, hx, hy, z + face * 0.0045), disc(0.011, 0.045, hardware, hx, hy, z + face * 0.03));
    const lever = shadowed(new THREE.Mesh(metricUVs(new THREE.CylinderGeometry(bar, bar, length, 24)), hardware));
    lever.rotation.z = Math.PI / 2;
    lever.position.set(hx - (dirX * length) / 2, hy, out);
    body.add(lever);
    for (const u of [0, length]) {
      const end = shadowed(new THREE.Mesh(metricUVs(new THREE.SphereGeometry(bar, 24, 12)), hardware));
      end.position.set(hx - dirX * u, hy, out);
      body.add(end);
    }
    if (entry) body.add(boxMesh(0.068, 0.15, 0.022, hardware, hx, hy + 0.135, z + face * 0.011, 0.01));
  }
  if (entry) {
    // Door closer on the interior face: body on the leaf, arm up to the head.
    const face = iz;
    const z = zc + face * (thick / 2);
    const silver = ctx.satin('#b7b9bb');
    const cx = dirX * Math.min(0.3, width / 2);
    body.add(boxMesh(0.29, 0.062, 0.05, silver, cx, top - 0.09, z + face * 0.025, 0.006));
    body.add(boxMesh(0.3, 0.016, 0.014, silver, cx + dirX * 0.12, top - 0.035, z + face * 0.05, 0.003));
    body.add(boxMesh(0.02, 0.03, 0.02, silver, cx, top - 0.047, z + face * 0.04, 0.003));
  }
  // butt hinges, visible on the swing side of the hinge jamb
  if (o.style !== 'panel') {
    for (const y of [bottom + 0.22, (bottom + top) / 2, top - 0.22]) {
      const pin = shadowed(new THREE.Mesh(metricUVs(new THREE.CylinderGeometry(0.006, 0.006, 0.1, 16)), ctx.metal));
      pin.position.set(0, y, zc + swing * (thick / 2));
      body.add(pin);
    }
  }
}

// ---------------------------------------------------------------- floors and ceilings

export function buildFloors(apartment: Apartment, library: MaterialLibrary): THREE.Group {
  const root = new THREE.Group();
  root.name = 'floors';
  for (const room of apartment.rooms) {
    const material = library.floor(room.floor.material, room.floor.color);
    const angle = THREE.MathUtils.degToRad(room.floor.direction);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // World-space UVs, so planks line up between rooms.
    const uv = ([x, z]: Vec2): Vec2 => [x * c + z * s, x * s - z * c];
    const mesher = new Mesher();
    mesher.cap(material, room.polygon, 0, true, uv);
    mesher.cap(material, room.polygon, -SLAB, false, uv);
    mesher.sides(material, room.polygon, -SLAB, 0);
    mesher.addTo(root, { kind: 'floor', roomId: room.id });
  }
  return root;
}

export function buildCeilings(apartment: Apartment, library: MaterialLibrary): THREE.Group {
  const root = new THREE.Group();
  root.name = 'ceilings';
  const material = library.surface('paint', apartment.defaults.ceilingColor);
  const heightOf = (room: Room) => room.ceilingHeight ?? apartment.defaults.ceilingHeight;
  // Every slab reaches up past the highest ceiling, so a lower one is a solid soffit whose sides close the step.
  const top = Math.max(0, ...apartment.rooms.filter((room) => !room.outdoor).map(heightOf)) + SLAB;
  for (const room of apartment.rooms) {
    if (room.outdoor) continue;
    const h = heightOf(room);
    const mesher = new Mesher();
    mesher.cap(material, room.polygon, h, false);
    mesher.cap(material, room.polygon, top, true);
    mesher.sides(material, room.polygon, h, top);
    mesher.addTo(root, { kind: 'ceiling', roomId: room.id });
  }
  return root;
}
