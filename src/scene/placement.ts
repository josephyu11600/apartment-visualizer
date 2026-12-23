/** Pure placement maths on the floor plan: oriented footprints, wall snapping, clamping and overlap. */
import type { Apartment, Room, Vec2, Wall } from '../apartment/schema';
import { roomAt } from '../apartment/geometry';
import { normaliseTilt, orientedDims, type Tilt } from '../catalog/orientation';
import type { Asset, Dims, Mount, PlacedItem } from '../catalog/types';

/** Set while a pointer press belongs to furniture, so camera controls leave it alone. */
export const pointerClaim = { active: false };

const WALL_SNAP = 0.25;
const WALL_GAP = 0.01;
const ALIGN = 0.06;
const GRID = 0.05;
const OVERLAP = 0.01;

export interface WallFace { wallId: string; a: Vec2; b: Vec2; normal: Vec2; wall: Wall }
export interface Obstacle {
  id: string;
  position: [number, number, number];
  rotation: number;
  dims: Dims;
  mount: Mount;
  solid: boolean;
}
export interface Guide { from: Vec2; to: Vec2 }
export interface Placement {
  position: [number, number, number];
  rotation: number;
  valid: boolean;
  guides: Guide[];
}
export interface PlacementInput {
  apartment: Apartment;
  asset: Pick<Asset, 'mount' | 'mountHeight' | 'solid'>;
  /** The space the item takes up: orientedDims() of a tipped one. */
  dims: Dims;
  /** Wanted origin. `y` undefined means "no height chosen yet" (wall items use mountHeight). */
  desired: { x: number; y?: number; z: number };
  rotation: number;
  /** Everything else in the scene; must not contain the item being placed. */
  others: Obstacle[];
  snap: boolean;
  /** World normal of the surface under the pointer. */
  hitNormal?: [number, number, number];
}

export const toObstacle = (item: PlacedItem, asset: Pick<Asset, 'mount' | 'solid'>): Obstacle => ({
  id: item.id, position: item.position, rotation: item.rotation, dims: orientedDims(item.dims, item.tilt), mount: asset.mount, solid: asset.solid !== false,
});

const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const along = (p: Vec2, d: Vec2, s: number): Vec2 => [p[0] + d[0] * s, p[1] + d[1] * s];
const snapTo = (v: number, step: number) => Math.round(v / step) * step;
const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Local +x and +z axes of something yawed by `r` radians about +y. */
export const axes = (r: number): { x: Vec2; z: Vec2 } => ({ x: [Math.cos(r), -Math.sin(r)], z: [Math.sin(r), Math.cos(r)] });

/** Footprint corners of a w×d rectangle. Wall items have their origin at the back face. */
export function footprint(position: Vec2, rotation: number, w: number, d: number, mount: Mount = 'floor'): Vec2[] {
  const { x, z } = axes(rotation);
  const c = mount === 'wall' ? along(position, z, d / 2) : position;
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => along(along(c, x, (i * w) / 2), z, (j * d) / 2));
}

export const obstacleFootprint = (o: Obstacle) => footprint([o.position[0], o.position[2]], o.rotation, o.dims[0], o.dims[2], o.mount);

function verticalRange(mount: Mount, y: number, h: number): [number, number] {
  if (mount === 'ceiling') return [y - h, y];
  if (mount === 'wall') return [y - h / 2, y + h / 2];
  return [y, y + h];
}

/** Minimum translation that moves convex polygon `a` out of `b`, or null when they overlap by less than `tolerance`. */
export function penetration(a: Vec2[], b: Vec2[], tolerance = OVERLAP): { axis: Vec2; depth: number } | null {
  let best: { axis: Vec2; depth: number } | null = null;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const e = sub(poly[(i + 1) % poly.length], poly[i]);
      const len = Math.hypot(e[0], e[1]);
      if (len < 1e-9) continue;
      const n: Vec2 = [-e[1] / len, e[0] / len];
      const pa = a.map((p) => dot(p, n));
      const pb = b.map((p) => dot(p, n));
      const push = Math.max(...pb) - Math.min(...pa);
      const pull = Math.max(...pa) - Math.min(...pb);
      const depth = Math.min(push, pull);
      if (depth <= tolerance) return null;
      if (!best || depth < best.depth) best = { axis: push < pull ? n : [-n[0], -n[1]], depth };
    }
  }
  return best;
}

function wallFrame(apartment: Apartment, wall: Wall) {
  const d = sub(wall.end, wall.start);
  const length = Math.hypot(d[0], d[1]) || 1e-9;
  const dir: Vec2 = [d[0] / length, d[1] / length];
  const normal: Vec2 = [-dir[1], dir[0]];
  return { dir, normal, length, thickness: wall.thickness ?? apartment.defaults.wallThickness };
}

export function wallBox(apartment: Apartment, wall: Wall): Vec2[] {
  const { normal, thickness } = wallFrame(apartment, wall);
  const h = thickness / 2;
  return [along(wall.start, normal, -h), along(wall.end, normal, -h), along(wall.end, normal, h), along(wall.start, normal, h)];
}

/** Both faces of every wall that look into a room, with normals pointing into that room. */
export function wallFaces(apartment: Apartment): WallFace[] {
  const faces: WallFace[] = [];
  for (const wall of apartment.walls) {
    const f = wallFrame(apartment, wall);
    for (const s of [1, -1]) {
      const normal: Vec2 = [f.normal[0] * s, f.normal[1] * s];
      const a = along(wall.start, normal, f.thickness / 2);
      const b = along(wall.end, normal, f.thickness / 2);
      const inRoom = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].some((t) => {
        const p = along(along(a, f.dir, t * f.length), normal, 0.05);
        return !!roomAt(apartment, p[0], p[1]);
      });
      if (inRoom) faces.push({ wallId: wall.id, a, b, normal, wall });
    }
  }
  return faces;
}

/** The room under `p`, or the nearest one with a point just inside it. */
function locate(apartment: Apartment, p: Vec2): { room: Room; point: Vec2 } {
  const inside = roomAt(apartment, p[0], p[1]);
  if (inside) return { room: inside, point: p };
  let best = { room: apartment.rooms[0], point: p, dist: Infinity };
  for (const room of apartment.rooms) {
    room.polygon.forEach((a, i) => {
      const e = sub(room.polygon[(i + 1) % room.polygon.length], a);
      const t = clamp(dot(sub(p, a), e) / (dot(e, e) || 1), 0, 1);
      const q = along(a, e, t);
      const dist = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (dist < best.dist) best = { room, point: q, dist };
    });
  }
  const n = best.room.polygon.length;
  const centre = best.room.polygon.reduce<Vec2>((s, q) => [s[0] + q[0] / n, s[1] + q[1] / n], [0, 0]);
  const e = sub(centre, best.point);
  const len = Math.hypot(e[0], e[1]) || 1;
  return { room: best.room, point: along(best.point, e, Math.min(0.2, len) / len) };
}

/** Moves a footprint centre until its footprint leaves every wall, staying on `ref`'s side. */
function clampToWalls(apartment: Apartment, pos: Vec2, ref: Vec2, corners: (p: Vec2) => Vec2[]): { position: Vec2; stuck: boolean } {
  let p = pos;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const wall of apartment.walls) {
      const quad = corners(p);
      const hit = penetration(quad, wallBox(apartment, wall), 0.001);
      if (!hit) continue;
      const f = wallFrame(apartment, wall);
      const rel = sub(ref, wall.start);
      const t = dot(rel, f.dir);
      if (t >= 0 && t <= f.length) {
        const s = dot(rel, f.normal) >= 0 ? 1 : -1;
        const n: Vec2 = [f.normal[0] * s, f.normal[1] * s];
        const deepest = Math.min(...quad.map((c) => dot(sub(c, wall.start), n)));
        p = along(p, n, f.thickness / 2 - deepest);
      } else {
        p = along(p, hit.axis, hit.depth);
      }
      moved = true;
    }
    if (!moved) break;
  }
  return { position: p, stuck: apartment.walls.some((w) => penetration(corners(p), wallBox(apartment, w), 0.005) !== null) };
}

const collides = (quad: Vec2[], range: [number, number], o: { quad: Vec2[]; range: [number, number] }) =>
  Math.min(range[1], o.range[1]) - Math.max(range[0], o.range[0]) > OVERLAP && penetration(quad, o.quad) !== null;

export function solids(apartment: Apartment, others: Obstacle[]) {
  return [
    ...others.filter((o) => o.solid).map((o) => ({ quad: obstacleFootprint(o), range: verticalRange(o.mount, o.position[1], o.dims[1]), mount: o.mount as Mount | 'fixture' })),
    ...apartment.fixtures.map((f) => ({
      quad: footprint(f.position, (-f.rotation * Math.PI) / 180, f.size[0], f.size[2]),
      range: [f.elevation, f.elevation + f.size[1]] as [number, number],
      mount: 'fixture' as const,
    })),
  ];
}

/** Distance from `from` along unit `dir` to the first edge of any polygon, or null. */
export function rayDistance(from: Vec2, dir: Vec2, polygons: Vec2[][]): number | null {
  let best: number | null = null;
  for (const poly of polygons) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const e = sub(poly[(i + 1) % poly.length], a);
      const den = dir[0] * e[1] - dir[1] * e[0];
      if (Math.abs(den) < 1e-9) continue;
      const w = sub(a, from);
      const t = (w[0] * e[1] - w[1] * e[0]) / den;
      const u = (w[0] * dir[1] - w[1] * dir[0]) / den;
      if (t >= -0.005 && u >= 0 && u <= 1 && (best === null || t < best)) best = Math.max(0, t);
    }
  }
  return best;
}

export function ceilingHeightAt(apartment: Apartment, x: number, z: number): number {
  return locate(apartment, [x, z]).room.ceilingHeight ?? apartment.defaults.ceilingHeight;
}

export function resolvePlacement(input: PlacementInput): Placement {
  if (input.asset.mount === 'wall') return placeOnWall(input);
  const { apartment, asset, dims, desired, others, snap, hitNormal } = input;
  const [w, h, d] = dims;
  const mount = asset.mount;
  const solid = asset.solid !== false;
  const { room, point: ref } = locate(apartment, [desired.x, desired.z]);
  let p: Vec2 = ref;
  let rotation = input.rotation;
  const guides: Guide[] = [];
  /** World axes already fixed by a wall or a neighbour. */
  const fixed = [false, false];

  if (snap && mount === 'floor' && solid) {
    const candidates = wallFaces(apartment).flatMap((face) => {
      const dir = sub(face.b, face.a);
      const len = Math.hypot(dir[0], dir[1]);
      const rel = sub(ref, face.a);
      const t = dot(rel, dir) / len;
      const dist = dot(rel, face.normal);
      if (t < -0.1 || t > len + 0.1 || dist < -(face.wall.thickness ?? apartment.defaults.wallThickness)) return [];
      return [{ face, dist }];
    });
    const facing = axes(input.rotation).z;
    // Prefer the wall the item already backs onto, so corners don't flip back and forth.
    const score = (c: (typeof candidates)[number]) => c.dist - d / 2 - (dot(facing, c.face.normal) > 0.99 ? 0.05 : 0);
    const back = candidates.filter((c) => c.dist - d / 2 <= WALL_SNAP).sort((a, b) => score(a) - score(b))[0];
    if (back) {
      const n = back.face.normal;
      rotation = Math.atan2(n[0], n[1]);
      p = along(p, n, d / 2 + WALL_GAP - back.dist);
      // Second wall of a corner: the item's side goes flush.
      const side = candidates
        .filter((c) => Math.abs(dot(c.face.normal, n)) < 0.3 && c.dist - w / 2 <= WALL_SNAP)
        .sort((a, b) => a.dist - b.dist)[0];
      if (side) p = along(p, side.face.normal, w / 2 + WALL_GAP - dot(sub(p, side.face.a), side.face.normal));
      for (const n2 of [n, side?.face.normal]) {
        if (!n2) continue;
        if (Math.abs(n2[0]) > 0.99) fixed[0] = true;
        else if (Math.abs(n2[1]) > 0.99) fixed[1] = true;
        else fixed[0] = fixed[1] = true; // angled wall: keep flush, no grid
      }
    }
  }

  const corners = (q: Vec2) => footprint(q, rotation, w, d);

  if (snap) {
    const bounds = (quad: Vec2[], k: 0 | 1) => {
      const v = quad.map((c) => c[k]);
      return [Math.min(...v), (Math.min(...v) + Math.max(...v)) / 2, Math.max(...v)];
    };
    const neighbours = solid ? solids(apartment, others.filter((o) => o.mount === 'floor' || o.mount === mount)) : [];
    for (const k of [0, 1] as const) {
      if (fixed[k]) continue;
      const mine = bounds(corners(p), k);
      const other = k === 0 ? 1 : 0;
      let best: { delta: number; line: number; quad: Vec2[] } | null = null;
      for (const nb of neighbours) {
        const theirs = bounds(nb.quad, k);
        // Only neighbours that are reasonably close along the other axis.
        const mo = bounds(corners(p), other);
        const to = bounds(nb.quad, other);
        if (Math.max(mo[0] - to[2], to[0] - mo[2]) > 1) continue;
        for (const a of mine) {
          for (const b of theirs) {
            if (Math.abs(b - a) <= ALIGN && (!best || Math.abs(b - a) < Math.abs(best.delta))) best = { delta: b - a, line: b, quad: nb.quad };
          }
        }
      }
      if (best) {
        p = k === 0 ? [p[0] + best.delta, p[1]] : [p[0], p[1] + best.delta];
        const span = [...bounds(corners(p), other), ...bounds(best.quad, other)];
        const lo = Math.min(...span);
        const hi = Math.max(...span);
        guides.push(k === 0 ? { from: [best.line, lo], to: [best.line, hi] } : { from: [lo, best.line], to: [hi, best.line] });
      } else {
        p = k === 0 ? [snapTo(p[0], GRID), p[1]] : [p[0], snapTo(p[1], GRID)];
      }
    }
  }

  const clamped = clampToWalls(apartment, p, ref, corners);
  p = clamped.position;
  let valid = !clamped.stuck;
  const ceiling = room.ceilingHeight ?? apartment.defaults.ceilingHeight;

  let y = 0;
  if (mount === 'ceiling') {
    y = ceiling;
    if (room.outdoor || h > ceiling) valid = false;
  } else if (mount === 'surface') {
    if (hitNormal && hitNormal[1] > 0.7 && desired.y !== undefined) y = Math.max(0, desired.y);
    else {
      for (const s of solids(apartment, others)) {
        const top = s.range[1];
        if (top < ceiling - 0.05 && top > y && penetration(s.quad, footprint(p, 0, 0.02, 0.02), 0.001)) y = top;
      }
    }
  }

  if (solid) {
    const range = verticalRange(mount, y, h);
    const quad = corners(p);
    if (solids(apartment, others).some((s) => collides(quad, range, s))) valid = false;
  }
  return { position: [p[0], y, p[1]], rotation: wrapAngle(rotation), valid, guides };
}

function placeOnWall({ apartment, asset, dims, desired, others, snap, hitNormal }: PlacementInput): Placement {
  const [w, h, d] = dims;
  const want: Vec2 = [desired.x, desired.z];
  let faces = wallFaces(apartment);
  if (hitNormal && Math.abs(hitNormal[1]) < 0.5) {
    const matching = faces.filter((f) => f.normal[0] * hitNormal[0] + f.normal[1] * hitNormal[2] > 0.7);
    if (matching.length) faces = matching;
  }
  let best: { face: WallFace; dist: number; t: number; len: number; dir: Vec2 } | null = null;
  for (const face of faces) {
    const e = sub(face.b, face.a);
    const len = Math.hypot(e[0], e[1]) || 1e-9;
    const dir: Vec2 = [e[0] / len, e[1] / len];
    const t = dot(sub(want, face.a), dir);
    const q = along(face.a, dir, clamp(t, 0, len));
    // A small penalty for being behind the face picks the side the pointer is on.
    const dist = Math.hypot(want[0] - q[0], want[1] - q[1]) + (dot(sub(want, face.a), face.normal) < -0.01 ? 0.05 : 0);
    if (!best || dist < best.dist) best = { face, dist, t, len, dir };
  }
  if (!best) return { position: [desired.x, desired.y ?? 1.5, desired.z], rotation: 0, valid: false, guides: [] };
  const { face, len, dir } = best;
  const rotation = Math.atan2(face.normal[0], face.normal[1]);
  let t = clamp(snap ? snapTo(best.t, GRID) : best.t, w / 2, len - w / 2);
  const off = (s: number) => along(along(face.a, dir, s), face.normal, 0.002);
  // Slide out of walls that meet this one at the ends.
  const inside = along(off(clamp(t, 0.05, len - 0.05)), face.normal, 0.05);
  const clamped = clampToWalls(apartment, off(t), inside, (q) => footprint(along(q, face.normal, 0.003), rotation, w, d, 'wall'));
  const p = clamped.position;
  t = dot(sub(p, face.a), dir);

  const ceiling = ceilingHeightAt(apartment, inside[0], inside[1]);
  const wanted = desired.y ?? asset.mountHeight ?? 1.5;
  const y = clamp(snap && desired.y !== undefined ? snapTo(wanted, GRID) : wanted, h / 2, ceiling - h / 2);

  let valid = !clamped.stuck && h <= ceiling && w <= len + 0.001;
  const range = verticalRange('wall', y, h);
  // Openings are measured from the wall's start; the face runs the same way.
  for (const o of face.wall.openings) {
    if (Math.min(t + w / 2, o.offset + o.width) - Math.max(t - w / 2, o.offset) > OVERLAP
      && Math.min(range[1], o.sill + o.height) - Math.max(range[0], o.sill) > OVERLAP) valid = false;
  }
  if (asset.solid !== false) {
    const quad = footprint(p, rotation, w, d, 'wall');
    if (solids(apartment, others).some((s) => collides(quad, range, s))) valid = false;
  }
  return { position: [p[0], y, p[1]], rotation: wrapAngle(rotation), valid, guides: [] };
}

/** Re-seats an item in a new orientation where it stands, backing out of any wall it now reaches. */
export function retilt(
  apartment: Apartment,
  asset: Pick<Asset, 'mount' | 'mountHeight' | 'solid'>,
  item: PlacedItem,
  next: { rotation: number; tilt?: Tilt },
  others: Obstacle[],
): { position: [number, number, number]; rotation: number; tilt: Tilt | undefined; valid: boolean } {
  const tilt = normaliseTilt(next.tilt);
  const [x, y, z] = item.position;
  const res = resolvePlacement({
    apartment, asset, dims: orientedDims(item.dims, tilt), desired: { x, y, z }, rotation: next.rotation, others, snap: false,
    // Stay on the wall face, or the surface, it is on now.
    hitNormal: asset.mount === 'wall' ? [Math.sin(item.rotation), 0, Math.cos(item.rotation)] : [0, 1, 0],
  });
  return { position: res.position, rotation: res.rotation, tilt, valid: res.valid };
}
