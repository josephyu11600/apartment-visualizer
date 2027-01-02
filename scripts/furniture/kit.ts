/**
 * What a furniture model is written with: the app's own geometry helpers and materials, plus shapes that product photos often
 * need. See .claude/skills/create-furniture/SKILL.md.
 *
 * Metres, +y up, the front faces +z, centred on x and z. Floor pieces stand on y = 0.
 */
import * as THREE from 'three';
import * as shapes from '../../src/catalog/geometry';
import type { V3 } from '../../src/catalog/geometry';
import type { Category, Dims, Mount } from '../../src/catalog/types';
import type { FullMaterialLibrary } from '../../src/materials/library';
import type { Coordinate, Unknowns } from './camera';

/** A point on a side view: [z, y]. A third number rounds that corner to this radius. */
export type ProfilePoint = [z: number, y: number, radius?: number];

/** The side view as evenly spaced points, with its rounded corners. */
export function profile(points: ProfilePoint[], step = 0.008): THREE.Vector2[] {
  const at = points.map(([z, y]) => new THREE.Vector2(z, y));
  const path = new THREE.CurvePath<THREE.Vector2>();
  let from = at[0]!.clone();
  for (let i = 1; i < at.length; i++) {
    const corner = at[i]!, radius = points[i]![2] ?? 0, next = at[i + 1];
    if (!radius || !next) { path.add(new THREE.LineCurve(from, corner)); from = corner.clone(); continue; }
    const back = at[i - 1]!.clone().sub(corner), on = next.clone().sub(corner);
    const half = Math.acos(THREE.MathUtils.clamp(back.clone().normalize().dot(on.clone().normalize()), -1, 1)) / 2;
    // The rounding may use at most half of each side, so neighbouring corners never collide.
    const cut = Math.min(radius / Math.tan(half), back.length() * 0.5, on.length() * 0.5);
    const r = cut * Math.tan(half);
    const a = corner.clone().add(back.setLength(cut)), b = corner.clone().add(on.setLength(cut));
    path.add(new THREE.LineCurve(from, a));
    // A cubic that stays within a thousandth of a true arc up to a quarter turn, and close beyond.
    const k = (4 / 3) * Math.tan((Math.PI - 2 * half) / 4) * r;
    path.add(new THREE.CubicBezierCurve(a, a.clone().add(corner.clone().sub(a).setLength(k)), b.clone().add(corner.clone().sub(b).setLength(k)), b));
    from = b.clone();
  }
  // A corner without straight parts leaves zero-length lines behind.
  path.curves = path.curves.filter((c) => c.getLength() > 1e-6);
  return path.getSpacedPoints(Math.max(2, Math.ceil(path.getLength() / step)));
}

/** Unit normals of a side view, to the left of its direction of travel ([z, y]: travelling to +z, left is up). */
const normals = (p: THREE.Vector2[]) => p.map((_, i) => {
  const t = p[Math.min(p.length - 1, i + 1)]!.clone().sub(p[Math.max(0, i - 1)]!).normalize();
  return new THREE.Vector2(-t.y, t.x);
});

/** Distance travelled at each point. */
const travel = (p: THREE.Vector2[]) => { let s = 0; return p.map((q, i) => (s += i ? q.distanceTo(p[i - 1]!) : 0)); };

type Along = number | ((t: number) => number);
const value = (v: Along, t: number) => (typeof v === 'number' ? v : v(t));

/** A lattice of points to triangles, with grain running along the length. `uv` is in metres. */
function surface(rows: V3[][], uv: (i: number, j: number) => [number, number], closed: boolean): THREE.BufferGeometry {
  const position: number[] = [], uvs: number[] = [], index: number[] = [];
  const n = rows[0]!.length;
  rows.forEach((row, i) => row.forEach((p, j) => { position.push(...p); uvs.push(...uv(i, j)); }));
  for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < n; j++) {
    const a = i * n + j, b = a + 1, c = a + n, d = c + 1;
    index.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (closed) {
    // First and last point of a ring are one point on the surface, with one normal.
    const normal = g.getAttribute('normal');
    for (let i = 0; i < rows.length; i++) {
      const a = i * n, b = a + n - 1;
      const m = new THREE.Vector3().fromBufferAttribute(normal, a).add(new THREE.Vector3().fromBufferAttribute(normal, b)).normalize();
      normal.setXYZ(a, ...m.toArray()); normal.setXYZ(b, ...m.toArray());
    }
  }
  return g.toNonIndexed();
}

/** Outline of a rounded rectangle, w across by h high, starting and ending at the same point. Counter-clockwise. */
export function roundedRect(w: number, h: number, r: number, steps = 3): [number, number][] {
  const e = Math.min(r, w / 2.01, h / 2.01), out: [number, number][] = [];
  for (const [sx, sy, from] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const) for (let i = 0; i <= steps; i++) {
    const a = (from + i / steps) * (Math.PI / 2);
    out.push([sx * (w / 2 - e) + Math.cos(a) * e, sy * (h / 2 - e) + Math.sin(a) * e]);
  }
  out.push([...out[0]!]);
  return out;
}

/**
 * A strip of bent wood or flat metal: a side view swept to `width`, with eased edges and flat ends. The points run along its middle.
 * `thickness` and `width` may vary along the way (t from 0 to 1). `x` is where its middle sits.
 */
export function band(points: ProfilePoint[], width: Along, thickness: Along, { x = 0, ease = 0.003, step = 0.008 } = {}): THREE.BufferGeometry {
  const path = profile(points, step), side = normals(path), s = travel(path);
  const rows = path.map((p, i) => {
    const t = i / (path.length - 1);
    return roundedRect(value(width, t), value(thickness, t), ease).map(([u, v]): V3 => [x + u, p.y + side[i]!.y * v, p.x + side[i]!.x * v]);
  });
  const ring = roundedRect(value(width, 0), value(thickness, 0), ease);
  let around = 0;
  const reach = ring.map((q, j) => (around += j ? Math.hypot(q[0] - ring[j - 1]![0], q[1] - ring[j - 1]![1]) : 0));
  const body = surface(rows, (i, j) => [s[i]!, reach[j]!], true);
  const cap = (row: V3[], flip: boolean) => {
    const middle = row.reduce<V3>((m, p) => [m[0] + p[0] / row.length, m[1] + p[1] / row.length, m[2] + p[2] / row.length], [0, 0, 0]);
    const position: number[] = [], uv: number[] = [];
    for (let j = 0; j + 1 < row.length; j++) for (const q of flip ? [middle, row[j + 1]!, row[j]!] : [middle, row[j]!, row[j + 1]!]) { position.push(...q); uv.push(q[0], q[1]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  };
  return join([body, cap(rows[0]!, true), cap(rows.at(-1)!, false)]);
}

/** A rail from side to side, centred on the origin: `height` stands upright and its middle bows to +z (or -z if negative). */
export function rail(length: number, height: number, thickness: number, bow = 0, ease = 0.003): THREE.BufferGeometry {
  const n = bow ? 12 : 1;
  const points = Array.from({ length: n + 1 }, (_, i): ProfilePoint => { const k = (i / n) * 2 - 1; return [(k * length) / 2, bow * (1 - k * k)]; });
  // A strip runs along z, lies flat and is as wide as x; turned so that x, y, z become y, z, x.
  return band(points, height, thickness, { ease, step: bow ? 0.02 : length }).applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
}

/** One geometry from several with the same attributes. */
function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const size = name === 'uv' ? 2 : 3;
    out.setAttribute(name, new THREE.Float32BufferAttribute(list.flatMap((g) => [...g.getAttribute(name).array]), size));
  }
  return out;
}

export interface PadOptions {
  /** Distances along the side view, metres, of seams stitched across the pad. */
  seams?: number[];
  /** How deep a seam pulls in, metres. */
  seamDepth?: number;
  /** How far the top stands up in the middle, across the width. */
  crown?: number;
  /** Corner radius seen from the front. */
  corner?: number;
  /** Radius of the cord round the edge; 0 for none. */
  piping?: number;
  /** How far the middle hangs down between the sides, metres, at each point along the way (t from 0 to 1). */
  sag?: Along;
  /** Depth of creases and unevenness. */
  wrinkle?: number;
  x?: number;
  seed?: number;
}

/**
 * A cushion that follows a side view: seat and back in one, or a mattress topper. The points run along its UNDERSIDE, and it
 * swells to the left of the direction of travel. Returns the cloth and its piping, to be added to one material.
 */
export function pad(points: ProfilePoint[], width: Along, thickness: number, options: PadOptions = {}): THREE.BufferGeometry[] {
  const { seams = [], seamDepth = 0.008, crown = 0.006, corner = 0.04, piping = 0.003, wrinkle = 0.002, sag = 0, x = 0, seed = 1 } = options;
  const path = profile(points, 0.004), side = normals(path), s = travel(path), total = s.at(-1)!;
  const N = 36;
  /** Half the width at a distance along: the corners are rounded. */
  const half = (d: number) => {
    const e = Math.min(d, total - d), w = value(width, d / total);
    return e >= corner ? w / 2 : w / 2 - corner + Math.sqrt(Math.max(0, corner ** 2 - (corner - e) ** 2));
  };
  const at = (i: number, u: number, top: boolean): V3 => {
    const d = s[i]!, h = half(d), rim = Math.min(0.5 * thickness, 0.02);
    // Distance in from the nearest edge: the pad is round there and full further in.
    const edge = Math.min((1 - Math.abs(u)) * h, Math.min(d, total - d) * 1.2 + 0.0001);
    const round = Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, edge / rim)) ** 2));
    const near = seams.length ? Math.min(...seams.map((q) => Math.abs(q - d))) : Infinity;
    const pull = seamDepth * Math.exp(-((near / 0.004) ** 2));
    const lumps = shapes.noise(u * 4 + seed, d * 9, seed) * 0.6 + shapes.noise(u * 13, d * 21, seed + 3) * 0.4;
    const middle = thickness / 2;
    const v = (top ? middle + round * (middle - pull + crown * (1 - u * u) + wrinkle * lumps) : middle - round * middle * 0.9)
      - value(sag, d / total) * (1 - u * u);
    return [x + u * h, path[i]!.y + side[i]!.y * v, path[i]!.x + side[i]!.x * v];
  };
  // Closer together at the edges, where the surface turns.
  const us = Array.from({ length: N + 1 }, (_, j) => Math.sin(((j / N) * 2 - 1) * (Math.PI / 2)) * 0.6 + ((j / N) * 2 - 1) * 0.4);
  const face = (top: boolean) => surface(path.map((_, i) => (top ? us.toReversed() : us).map((u) => at(i, u, top))), (i, j) => [(top ? -1 : 1) * us[j]! * half(total / 2), s[i]!], false);
  const out = [face(true), face(false)];
  if (piping > 0) {
    const loop: V3[] = [];
    const every = Math.max(1, 3);
    for (let i = 0; i < path.length; i += every) loop.push(at(i, 1, true));
    for (let k = 1; k < 16; k++) loop.push(at(path.length - 1, 1 - k / 8, true));
    for (let i = path.length - 1; i >= 0; i -= every) loop.push(at(i, -1, true));
    for (let k = 1; k < 16; k++) loop.push(at(0, -1 + k / 8, true));
    const apart = loop.filter((p, i) => { const q = loop[(i + 1) % loop.length]!; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 0.002; });
    out.push(shapes.tube(apart, piping, true, apart.length * 2, 6));
  }
  return out;
}

/** A straight member with any outline, turned to run from one point to another; `to` is scaled by `taper`. Its outline's v axis faces `face`. */
export function post(from: V3, to: V3, outline: [number, number][], { taper = 1, face = [0, 0, 1] as V3 } = {}): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), axis = b.clone().sub(a).normalize();
  // Cut level at both ends, as legs are: the outline lies flat whenever the member is more upright than not.
  const upright = Math.abs(axis.y) > 0.7;
  const v = new THREE.Vector3(...face);
  v.addScaledVector(upright ? new THREE.Vector3(0, 1, 0) : axis, -v.dot(upright ? new THREE.Vector3(0, 1, 0) : axis)).normalize();
  const u = v.clone().cross(upright ? new THREE.Vector3(0, Math.sign(axis.y), 0) : axis).normalize();
  const ring = (c: THREE.Vector3, k: number) => outline.map(([p, q]): V3 => c.clone().addScaledVector(u, p * k).addScaledVector(v, q * k).toArray() as V3);
  const rows = [ring(a, 1), ring(b, taper)];
  // The outline may run either way round; the surface must face out.
  const area = outline.reduce((sum, p, i) => { const q = outline[(i + 1) % outline.length]!; return sum + p[0] * q[1] - q[0] * p[1]; }, 0);
  if (area < 0) rows.forEach((r) => r.reverse());
  const position: number[] = [];
  const quad = (p: V3, q: V3, r: V3, t: V3) => position.push(...p, ...q, ...r, ...q, ...t, ...r);
  for (let j = 0; j + 1 < rows[0]!.length; j++) quad(rows[0]![j]!, rows[0]![j + 1]!, rows[1]![j]!, rows[1]![j + 1]!);
  for (let j = 0; j + 1 < rows[0]!.length; j++) { position.push(...from, ...rows[0]![j + 1]!, ...rows[0]![j]!); position.push(...to, ...rows[1]![j]!, ...rows[1]![j + 1]!); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  return creased(g, 35);
}

/** Normals that are smooth across gentle bends and sharp across edges steeper than `degrees`; UVs in metres. */
export function creased(source: THREE.BufferGeometry, degrees = 35): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  const p = g.getAttribute('position'), limit = Math.cos(THREE.MathUtils.degToRad(degrees));
  const faces: THREE.Vector3[] = [], around = new Map<string, number[]>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map((q) => Math.round(q * 1e5)).join();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    faces.push(c.sub(b).cross(a.sub(b)).clone());
    for (let k = i; k < i + 3; k++) { const at = key(k); if (!around.has(at)) around.set(at, []); around.get(at)!.push(i / 3); }
  }
  const unit = faces.map((f) => f.clone().normalize()), normal = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const own = unit[Math.floor(i / 3)]!, sum = new THREE.Vector3();
    for (const f of around.get(key(i))!) if (unit[f]!.dot(own) >= limit) sum.add(faces[f]!);
    (sum.lengthSq() ? sum.normalize() : own).toArray(normal, i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  return shapes.metreUVs(g);
}

export const kit = { THREE, ...shapes, profile, roundedRect, band, rail, pad, post, creased };
export type Kit = typeof kit & { materials: FullMaterialLibrary; parts: shapes.Parts };

export interface PhotoMatch {
  /** Path of the photo, relative to the model file. */
  photo: string;
  /** At least four, better six to ten, spread out: [x, y] in photo pixels, then the same point on the real piece in metres, or names of `unknowns`. */
  points: [pixel: [number, number], world: [Coordinate, Coordinate, Coordinate], label?: string][];
  /** Plain, evenly lit spots to compare colours at, in photo pixels. Pick ones the model covers as well. */
  colours?: { name: string; pixel: [number, number] }[];
  /** Outlines to measure: pixels that lie on a flat face of the piece. Their real positions are printed. */
  trace?: { name: string; axis: 'x' | 'y' | 'z'; at: number; pixels: [number, number][] }[];
}

export interface FurnitureModel {
  name: string;
  /** Width, height, depth of the whole piece as the shop states them, metres. */
  dims: Dims;
  mount?: Mount;
  category?: Category;
  /** Where the shape and sizes come from, and what was guessed. */
  notes?: string[];
  photos?: PhotoMatch[];
  /** Sizes to work out from the photos: a first guess and how far off it may be, in metres. */
  unknowns?: Unknowns;
  /** Adds everything to `kit.parts`. */
  build(kit: Kit): void;
}
