/** Walking, on the plan: what blocks a person, which openings they can use, and routes between two spots. */
import * as THREE from 'three';
import { roomAt } from '../apartment/geometry';
import type { Apartment, Vec2 } from '../apartment/schema';
import type { Asset, PlacedItem } from '../catalog/types';

/** Clearance kept from walls, and the smaller one kept from furniture so people can squeeze past. */
export const WALL_BODY = 0.25;
export const BOX_BODY = 0.18;

export interface Passage {
  wallId: string;
  openingId: string;
  type: string;
  sliding: boolean;
  hinge: 'start' | 'end';
  /** Wall start, unit direction along it, and unit normal. */
  origin: Vec2;
  dir: Vec2;
  normal: Vec2;
  half: number;
  /** The stretch along the wall that can actually be walked through once its door is open. */
  from: number;
  to: number;
}

/** Openings with a room on both sides. An entry door with nothing behind it stays shut. */
export function passages(a: Apartment): Passage[] {
  return a.walls.flatMap((wall) => {
    const dx = wall.end[0] - wall.start[0], dz = wall.end[1] - wall.start[1];
    const length = Math.hypot(dx, dz) || 1e-9;
    const dir: Vec2 = [dx / length, dz / length];
    const normal: Vec2 = [dir[1], -dir[0]];
    const half = (wall.thickness ?? a.defaults.wallThickness) / 2;
    return wall.openings.flatMap((o) => {
      if (o.type === 'window' || o.sill >= 0.2) return [];
      const centre = o.offset + o.width / 2;
      const room = (side: number) => roomAt(a, wall.start[0] + dir[0] * centre + normal[0] * (half + 0.12) * side, wall.start[1] + dir[1] * centre + normal[1] * (half + 0.12) * side);
      if (!room(1) || !room(-1)) return [];
      const sliding = o.type === 'door' && o.style === 'sliding';
      // Bypass leaves stack at the hinge jamb and keep covering that much.
      const count = Math.max(2, o.panes ?? 1);
      const covered = sliding ? (o.width - 0.008 + 0.035 * (count - 1)) / count : 0;
      return [{
        wallId: wall.id, openingId: o.id, type: o.type, sliding, hinge: o.hinge, origin: wall.start, dir, normal, half,
        from: o.offset + (o.hinge === 'start' ? covered : 0),
        to: o.offset + o.width - (o.hinge === 'end' ? covered : 0),
      }];
    });
  });
}

export interface Barrier { a: Vec2; b: Vec2; radius: number }

/** Wall pieces a person cannot walk through, as segments with a half thickness. */
export function barriers(a: Apartment, ways: Passage[] = passages(a)): Barrier[] {
  return a.walls.flatMap((wall) => {
    const dx = wall.end[0] - wall.start[0], dz = wall.end[1] - wall.start[1];
    const length = Math.hypot(dx, dz) || 1e-9;
    const at = (s: number): Vec2 => [wall.start[0] + (dx * s) / length, wall.start[1] + (dz * s) / length];
    const radius = (wall.thickness ?? a.defaults.wallThickness) / 2;
    // A little slack makes doorways forgiving.
    const gaps = ways.filter((p) => p.wallId === wall.id).map((p) => [p.from - 0.08, p.to + 0.08]).sort((p, q) => p[0]! - q[0]!);
    const out: Barrier[] = [];
    let from = 0;
    for (const [lo, hi] of [...gaps, [length, length]]) {
      if (lo! > from + 0.01) out.push({ a: at(from), b: at(Math.min(lo!, length)), radius });
      from = Math.max(from, hi!);
    }
    return out;
  });
}

/** An upright rectangle on the floor; `angle` is a three.js y rotation. */
export interface Box { x: number; z: number; hw: number; hd: number; angle: number }

/** Built-in fixtures and placed furniture that are in the way of a body. */
export function obstacleBoxes(a: Apartment, items: PlacedItem[], assetOf: (id: string) => Pick<Asset, 'mount' | 'solid'> | undefined): Box[] {
  const inBody = (bottom: number, height: number) => bottom < 1.2 && bottom + height > 0.3;
  const fixed = a.fixtures.filter((f) => inBody(f.elevation, f.size[1])).map((f) => ({
    x: f.position[0], z: f.position[1], hw: f.size[0] / 2, hd: f.size[2] / 2, angle: -THREE.MathUtils.degToRad(f.rotation),
  }));
  const loose = items.flatMap((item) => {
    const asset = assetOf(item.assetId);
    if (!asset || asset.solid === false || asset.mount === 'wall' || asset.mount === 'ceiling' || !inBody(item.position[1], item.dims[1])) return [];
    return [{ x: item.position[0], z: item.position[2], hw: item.dims[0] / 2, hd: item.dims[2] / 2, angle: item.rotation }];
  });
  return [...fixed, ...loose];
}

export interface World { walls: Barrier[]; boxes: Box[] }

function segmentDistance(w: Barrier, x: number, z: number) {
  const ex = w.b[0] - w.a[0], ez = w.b[1] - w.a[1];
  const t = THREE.MathUtils.clamp(((x - w.a[0]) * ex + (z - w.a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1);
  return Math.hypot(x - w.a[0] - ex * t, z - w.a[1] - ez * t);
}

/** Distance to a box (0 inside). */
function boxDistance(b: Box, x: number, z: number) {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  const lx = (x - b.x) * c - (z - b.z) * s, lz = (x - b.x) * s + (z - b.z) * c;
  return Math.hypot(Math.max(Math.abs(lx) - b.hw, 0), Math.max(Math.abs(lz) - b.hd, 0));
}

function pushOut(position: THREE.Vector3, world: World, skip: Set<Box>) {
  for (let pass = 0; pass < 3; pass++) {
    for (const b of world.boxes) {
      if (skip.has(b)) continue;
      const c = Math.cos(b.angle), s = Math.sin(b.angle);
      const lx = (position.x - b.x) * c - (position.z - b.z) * s, lz = (position.x - b.x) * s + (position.z - b.z) * c;
      let nx = lx - THREE.MathUtils.clamp(lx, -b.hw, b.hw), nz = lz - THREE.MathUtils.clamp(lz, -b.hd, b.hd);
      let d = Math.hypot(nx, nz);
      if (d >= BOX_BODY) continue;
      let by = BOX_BODY - d;
      if (d < 1e-6) {
        // The centre crossed the edge in one step: leave by the nearest face.
        const alongX = b.hw - Math.abs(lx) < b.hd - Math.abs(lz);
        nx = alongX ? Math.sign(lx) || 1 : 0;
        nz = alongX ? 0 : Math.sign(lz) || 1;
        d = 1;
        by = BOX_BODY + (alongX ? b.hw - Math.abs(lx) : b.hd - Math.abs(lz));
      }
      position.x += ((nx * c + nz * s) / d) * by;
      position.z += ((-nx * s + nz * c) / d) * by;
    }
    // Walls last: they always win.
    for (const w of world.walls) {
      const ex = w.b[0] - w.a[0], ez = w.b[1] - w.a[1];
      const t = THREE.MathUtils.clamp(((position.x - w.a[0]) * ex + (position.z - w.a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      const dx = position.x - w.a[0] - ex * t, dz = position.z - w.a[1] - ez * t;
      const d = Math.hypot(dx, dz), min = w.radius + WALL_BODY;
      if (d < min && d > 1e-6) {
        position.x += (dx / d) * (min - d);
        position.z += (dz / d) * (min - d);
      }
    }
  }
}

const already = new Set<Box>();

/**
 * Moves a walker in short steps, sliding along whatever is in the way. Furniture already overlapped is
 * ignored until it has been left, so nobody can be trapped.
 */
export function walkBy(position: THREE.Vector3, dx: number, dz: number, world: World) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.08));
  for (let i = 0; i < steps; i++) {
    already.clear();
    for (const b of world.boxes) if (boxDistance(b, position.x, position.z) < BOX_BODY - 0.02) already.add(b);
    position.x += dx / steps;
    position.z += dz / steps;
    pushOut(position, world, already);
  }
}

/**
 * Gentle centring in a doorway: someone heading through a little off-line is eased sideways instead of
 * snagging on the frame. Returns the sideways move for this step.
 */
export function doorAssist(ways: Passage[], x: number, z: number, dx: number, dz: number, out: { x: number; z: number }) {
  out.x = out.z = 0;
  const step = Math.hypot(dx, dz);
  if (step < 1e-6) return out;
  for (const p of ways) {
    const s = (x - p.origin[0]) * p.dir[0] + (z - p.origin[1]) * p.dir[1];
    const n = (x - p.origin[0]) * p.normal[0] + (z - p.origin[1]) * p.normal[1];
    const through = (dx * p.normal[0] + dz * p.normal[1]) / step;
    // Near it, mostly heading across it, toward it (or already in it), and roughly in line with it.
    if (Math.abs(n) > 0.9 || Math.abs(through) < 0.4 || (Math.abs(n) > p.half + 0.1 && through * n > 0)) continue;
    if (s < p.from - 0.35 || s > p.to + 0.35) continue;
    const margin = Math.min(0.42, (p.to - p.from) / 2);
    const want = THREE.MathUtils.clamp(s, p.from + margin, p.to - margin);
    const move = THREE.MathUtils.clamp(want - s, -step * 0.9, step * 0.9);
    out.x = p.dir[0] * move;
    out.z = p.dir[1] * move;
    return out;
  }
  return out;
}

/** Whether a door should stand open for someone at x, z facing (fx, fz). `open` widens the thresholds. */
export function doorWanted(p: Passage, x: number, z: number, fx: number, fz: number, open: boolean): boolean {
  const s = (x - p.origin[0]) * p.dir[0] + (z - p.origin[1]) * p.dir[1];
  const n = (x - p.origin[0]) * p.normal[0] + (z - p.origin[1]) * p.normal[1];
  const distance = Math.hypot(Math.max(p.from - s, 0, s - p.to), n);
  if (distance < (open ? 1 : 0.75)) return true;
  if (distance > (open ? 2.3 : 1.9)) return false;
  // Facing it: the line of sight crosses the opening.
  const fn = fx * p.normal[0] + fz * p.normal[1];
  if (Math.abs(fn) < 0.3) return false;
  const t = -n / fn;
  const cross = s + (fx * p.dir[0] + fz * p.dir[1]) * t;
  return t > 0 && cross > p.from && cross < p.to;
}

// ---------------------------------------------------------------- routes

/** `part` labels each free cell with its connected area (0 = blocked), so reachability needs no search. */
export interface Grid { x0: number; z0: number; cell: number; w: number; h: number; free: Uint8Array; part: Uint16Array }

export function buildGrid(a: Apartment, world: World, cell = 0.07): Grid {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const r of a.rooms) for (const [x, z] of r.polygon) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  const w = Math.ceil((x1 - x0) / cell) + 1, h = Math.ceil((z1 - z0) / cell) + 1;
  const free = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = x0 + i * cell, z = z0 + j * cell;
      if (world.walls.some((s) => segmentDistance(s, x, z) < s.radius + WALL_BODY - 0.005)) continue;
      if (world.boxes.some((b) => boxDistance(b, x, z) < BOX_BODY - 0.005)) continue;
      if (roomAt(a, x, z)) free[j * w + i] = 1;
    }
  }
  const part = new Uint16Array(w * h);
  const stack: number[] = [];
  let label = 0;
  for (let seed = 0; seed < free.length; seed++) {
    if (!free[seed] || part[seed]) continue;
    part[seed] = ++label;
    stack.push(seed);
    while (stack.length) {
      const c = stack.pop()!;
      const i = c % w;
      // Four-way is enough: diagonal steps are only allowed where both sides are free.
      for (const n of [i > 0 ? c - 1 : -1, i < w - 1 ? c + 1 : -1, c - w, c + w]) {
        if (n >= 0 && n < free.length && free[n] && !part[n]) { part[n] = label; stack.push(n); }
      }
    }
  }
  return { x0, z0, cell, w, h, free, part };
}

const cellOf = (g: Grid, x: number, z: number) => {
  const i = Math.round((x - g.x0) / g.cell), j = Math.round((z - g.z0) / g.cell);
  return i < 0 || j < 0 || i >= g.w || j >= g.h ? -1 : j * g.w + i;
};
const pointOf = (g: Grid, c: number): Vec2 => [g.x0 + (c % g.w) * g.cell, g.z0 + Math.floor(c / g.w) * g.cell];

export function nearestFree(g: Grid, x: number, z: number, accept: (p: Vec2) => boolean = () => true): Vec2 | null {
  const here = cellOf(g, x, z);
  if (here >= 0 && g.free[here] && accept([x, z])) return [x, z];
  let best: Vec2 | null = null, bestD = Infinity;
  for (let c = 0; c < g.free.length; c++) {
    if (!g.free[c]) continue;
    const p = pointOf(g, c);
    const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
    if (d < bestD && accept(p)) { best = p; bestD = d; }
  }
  return best;
}

/**
 * The spot nearest `to` that can be walked to from `from`, or null if there is none within `reach`.
 * Only looks around the target, so it is cheap enough to follow the pointer.
 */
export function reachable(g: Grid, from: Vec2, to: Vec2, reach: number): Vec2 | null {
  const start = nearestFree(g, from[0], from[1]);
  if (!start) return null;
  const label = g.part[cellOf(g, start[0], start[1])];
  const i0 = Math.round((to[0] - g.x0) / g.cell), j0 = Math.round((to[1] - g.z0) / g.cell);
  const span = Math.ceil(reach / g.cell);
  let best: Vec2 | null = null, bestD = reach * reach;
  for (let ring = 0; ring <= span && !(best && ring * g.cell > Math.sqrt(bestD) + g.cell); ring++) {
    for (let j = j0 - ring; j <= j0 + ring; j++) {
      const edge = j === j0 - ring || j === j0 + ring;
      for (let i = i0 - ring; i <= i0 + ring; i += edge || !ring ? 1 : 2 * ring) {
        if (i < 0 || j < 0 || i >= g.w || j >= g.h || g.part[j * g.w + i] !== label) continue;
        const p = pointOf(g, j * g.w + i);
        const d = (p[0] - to[0]) ** 2 + (p[1] - to[1]) ** 2;
        if (d < bestD) { best = p; bestD = d; }
      }
    }
  }
  return best;
}

function clear(g: Grid, a: Vec2, b: Vec2) {
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (g.cell / 2)) || 1;
  for (let i = 0; i <= steps; i++) {
    const c = cellOf(g, a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps);
    if (c < 0 || !g.free[c]) return false;
  }
  return true;
}

/**
 * The most open way to face on arriving somewhere: the longest clear line from `p`, preferring to keep
 * roughly the direction of travel. Returns a yaw.
 */
export function openYaw(g: Grid, p: Vec2, heading: number): number {
  let best = heading, score = 0;
  for (let k = -5; k <= 5; k++) {
    const yaw = heading + (k * Math.PI) / 8;
    let d = 0;
    while (d < 4 && clear(g, p, [p[0] - Math.sin(yaw) * (d + 0.15), p[1] - Math.cos(yaw) * (d + 0.15)])) d += 0.15;
    const value = (d + 0.2) * (1.6 + Math.cos(yaw - heading));
    if (value > score) { score = value; best = yaw; }
  }
  return best;
}

/**
 * Shortest walk from `from` toward `to`, around walls and furniture. Ends at the reachable spot nearest
 * the target. The result is straightened and starts at `from`.
 */
export function findPath(g: Grid, from: Vec2, to: Vec2): Vec2[] | null {
  const startPoint = nearestFree(g, from[0], from[1]);
  if (!startPoint) return null;
  const start = cellOf(g, startPoint[0], startPoint[1]);
  // Double precision: the heap compares against these exact values.
  const target = reachable(g, from, to, Infinity) ?? startPoint;
  const toGo = (c: number) => {
    const p = pointOf(g, c);
    return Math.hypot(p[0] - target[0], p[1] - target[1]) / g.cell;
  };
  const cost = new Float64Array(g.free.length).fill(Infinity);
  const back = new Int32Array(g.free.length).fill(-1);
  cost[start] = 0;
  // Binary heap of [estimated total, cell, cost so far].
  const heap: [number, number, number][] = [[toGo(start), start, 0]];
  const push = (item: [number, number, number]) => {
    let i = heap.push(item) - 1;
    while (i > 0 && heap[(i - 1) >> 1]![0] > item[0]) { heap[i] = heap[(i - 1) >> 1]!; i = (i - 1) >> 1; }
    heap[i] = item;
  };
  const pop = () => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= heap.length) break;
        if (k + 1 < heap.length && heap[k + 1]![0] < heap[k]![0]) k++;
        if (heap[k]![0] >= last[0]) break;
        heap[i] = heap[k]!;
        i = k;
      }
      heap[i] = last;
    }
    return top;
  };
  let goal = start, goalD = Infinity;
  while (heap.length) {
    const [, c, d] = pop();
    if (d > cost[c]!) continue;
    const miss = toGo(c);
    if (miss < goalD) { goal = c; goalD = miss; }
    if (miss < 0.5) break;
    const i = c % g.w, j = Math.floor(c / g.w);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const x = i + di, y = j + dj;
        if ((!di && !dj) || x < 0 || y < 0 || x >= g.w || y >= g.h || !g.free[y * g.w + x]) continue;
        // No cutting corners diagonally.
        if (di && dj && (!g.free[j * g.w + x] || !g.free[y * g.w + i])) continue;
        const n = y * g.w + x, next = d + (di && dj ? Math.SQRT2 : 1);
        if (next < cost[n]!) { cost[n] = next; back[n] = c; push([next + toGo(n), n, next]); }
      }
    }
  }
  const cells: Vec2[] = [];
  for (let c = goal; c >= 0; c = back[c]!) cells.push(pointOf(g, c));
  cells.reverse();
  cells[0] = startPoint;
  const out: Vec2[] = [from];
  if (Math.hypot(startPoint[0] - from[0], startPoint[1] - from[1]) > 0.01) out.push(startPoint);
  for (let i = 0; i < cells.length - 1;) {
    let k = cells.length - 1;
    while (k > i + 1 && !clear(g, cells[i]!, cells[k]!)) k--;
    out.push(cells[k]!);
    i = k;
  }
  return out;
}
