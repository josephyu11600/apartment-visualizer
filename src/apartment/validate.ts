import { Apartment } from './schema.ts';
import type { Vec2 } from './schema.ts';
import { pointInPolygon, polygonArea, resolveWall } from './geometry.ts';

export interface ParseResult {
  apartment?: Apartment;
  errors: string[];
  warnings: string[];
}

const formatPath = (path: readonly PropertyKey[]) =>
  path.reduce<string>((out, key) => (typeof key === 'number' ? `${out}[${key}]` : out ? `${out}.${String(key)}` : String(key)), '') || '(root)';

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dz);
}

function selfIntersects(polygon: Vec2[]): boolean {
  const side = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const n = polygon.length;
  const edge = (i: number): [Vec2, Vec2] => [polygon[i]!, polygon[(i + 1) % n]!];
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b] = edge(i);
      const [c, d] = edge(j);
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
      if (segmentDistance(c, a, b) < 1e-6 || segmentDistance(a, c, d) < 1e-6) return true;
    }
  }
  return false;
}

/**
 * Floor area of a room measured to the inner wall faces: the strip of each wall that
 * reaches inside the polygon is taken off, whether the polygon follows centrelines or faces.
 */
function clearArea(polygon: Vec2[], walls: { start: Vec2; end: Vec2; thickness: number }[]): number {
  const n = polygon.length;
  let signed = 0;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % n]!;
    signed += a[0] * b[1] - a[1] * b[0];
  });
  const turn = signed >= 0 ? 1 : -1;
  const edges = polygon.map((a, i) => {
    const b = polygon[(i + 1) % n]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const d: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const inward: Vec2 = [-d[1] * turn, d[0] * turn];
    let area = 0;
    let covered = 0;
    for (const w of walls) {
      const wl = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]);
      if (Math.abs((w.end[0] - w.start[0]) * d[1] - (w.end[1] - w.start[1]) * d[0]) > 0.02 * wl) continue;
      const offset = (w.start[0] - a[0]) * inward[0] + (w.start[1] - a[1]) * inward[1];
      const depth = offset + w.thickness / 2;
      if (depth <= 0 || offset - w.thickness / 2 > 0.02) continue;
      const u = [w.start, w.end].map((p) => (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]);
      const overlap = Math.min(length, Math.max(...u)) - Math.max(0, Math.min(...u));
      if (overlap <= 0) continue;
      area += overlap * depth;
      covered += overlap;
    }
    return { d, area, depth: covered ? area / covered : 0 };
  });
  let area = polygonArea(polygon);
  edges.forEach((e, i) => {
    const next = edges[(i + 1) % n]!;
    // Two strips overlap in a convex corner and leave a square uncovered at a reflex one.
    const corner = (e.d[0] * next.d[1] - e.d[1] * next.d[0]) * turn;
    area += -e.area + Math.sign(Math.abs(corner) < 0.01 ? 0 : corner) * e.depth * next.depth;
  });
  return area;
}

/** A room drawn inside a larger one (a soffit, say) adds no floor area. */
function nested(polygon: Vec2[], others: Vec2[][]): boolean {
  const centre: Vec2 = [polygon.reduce((s, p) => s + p[0], 0) / polygon.length, polygon.reduce((s, p) => s + p[1], 0) / polygon.length];
  const inset = polygon.map((p): Vec2 => [p[0] + (centre[0] - p[0]) * 0.02, p[1] + (centre[1] - p[1]) * 0.02]);
  return others.some((o) => polygonArea(o) > polygonArea(polygon) && inset.every((p) => pointInPolygon(p[0], p[1], o)));
}

export function parseApartment(json: unknown): ParseResult {
  const parsed = Apartment.safeParse(json);
  if (!parsed.success) {
    return { errors: parsed.error.issues.map((i) => `${formatPath(i.path)}: ${i.message}`), warnings: [] };
  }
  const apartment = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];
  const m = (v: number) => `${v.toFixed(3)} m`;

  const unique = (kind: string, items: { id: string }[]) => {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (seen.has(id)) errors.push(`duplicate ${kind} id "${id}"`);
      seen.add(id);
    }
  };
  unique('wall', apartment.walls);
  unique('opening', apartment.walls.flatMap((w) => w.openings));
  unique('room', apartment.rooms);
  unique('fixture', apartment.fixtures);
  unique('viewpoint', apartment.viewpoints);

  const walls = apartment.walls.map((wall) => ({ wall, r: resolveWall(wall, apartment) }));
  for (const { wall, r } of walls) {
    if (r.length < 0.01) errors.push(`wall "${wall.id}" has zero length`);
    wall.openings.forEach((o, i) => {
      if (o.offset + o.width > r.length + 1e-6) errors.push(`opening "${o.id}" runs outside wall "${wall.id}": ends at ${m(o.offset + o.width)}, wall is ${m(r.length)}`);
      if (o.sill + o.height > r.height + 1e-6) errors.push(`opening "${o.id}" is taller than wall "${wall.id}": top at ${m(o.sill + o.height)}, wall is ${m(r.height)}`);
      for (const p of wall.openings.slice(i + 1)) {
        const x = Math.min(o.offset + o.width, p.offset + p.width) - Math.max(o.offset, p.offset);
        const y = Math.min(o.sill + o.height, p.sill + p.height) - Math.max(o.sill, p.sill);
        if (x > 1e-6 && y > 1e-6) errors.push(`openings "${o.id}" and "${p.id}" overlap on wall "${wall.id}"`);
      }
      // Closet fronts (sliding, louvred) come in a much wider range than hinged doors.
      const [min, max] = o.style === 'sliding' ? [0.6, 4] : o.style === 'louver' ? [0.3, 1.8] : [0.6, 1.2];
      if (o.type === 'door' && (o.width < min || o.width > max)) warnings.push(`door "${o.id}" is ${m(o.width)} wide (usual ${min}–${max} m); check units`);
      if (o.style !== 'panel' && o.type !== 'door') warnings.push(`opening "${o.id}": style "${o.style}" only applies to type "door"`);
      if (o.slideOpen > 0 && o.style !== 'sliding') warnings.push(`opening "${o.id}": slideOpen only applies to style "sliding"`);
      if ((o.paneWidths || o.paneSplits) && o.type !== 'window') warnings.push(`opening "${o.id}": paneWidths/paneSplits only apply to windows`);
      const panes = o.paneWidths?.length ?? o.panes;
      if (o.paneWidths && !panes) errors.push(`opening "${o.id}": paneWidths is empty`);
      if (o.paneSplits && o.paneSplits.length > panes) warnings.push(`opening "${o.id}": paneSplits lists ${o.paneSplits.length} panes but the window has ${panes}`);
    });
    for (const [name, p] of [['start', wall.start], ['end', wall.end]] as const) {
      const others = walls.filter((w) => w.wall !== wall);
      const gap = Math.min(...others.map((w) => segmentDistance(p, w.wall.start, w.wall.end)));
      if (gap > 0.001 && gap < 0.15) warnings.push(`wall "${wall.id}" ${name} is ${m(gap)} short of touching another wall`);
    }
  }

  for (const room of apartment.rooms) {
    if (selfIntersects(room.polygon)) errors.push(`room "${room.id}" polygon intersects itself`);
    room.polygon.forEach((a, i) => {
      const b = room.polygon[(i + 1) % room.polygon.length]!;
      const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (walls.every((w) => segmentDistance(mid, w.wall.start, w.wall.end) > 0.4)) {
        warnings.push(`room "${room.id}" edge ${i} (${a.join(', ')} → ${b.join(', ')}) has no wall within 0.4 m (fine if open-plan)`);
      }
    });
  }

  const ceilings = [['defaults', apartment.defaults.ceilingHeight] as const, ...apartment.rooms.flatMap((r) => (r.ceilingHeight ? [[`room "${r.id}"`, r.ceilingHeight] as const] : []))];
  for (const [where, h] of ceilings) if (h < 2 || h > 5) warnings.push(`${where} ceiling height ${m(h)} is implausible; check units`);

  const indoor = apartment.rooms.filter((r) => !r.outdoor).map((r) => r.polygon);
  const solid = walls.map(({ wall, r }) => ({ start: wall.start, end: wall.end, thickness: r.thickness }));
  const area = indoor.filter((p) => !nested(p, indoor)).reduce((sum, p) => sum + clearArea(p, solid), 0);
  if (area < 10 || area > 1000) warnings.push(`indoor area ${area.toFixed(1)} m² is implausible; check units`);
  const stated = apartment.source.statedArea;
  if (stated && Math.abs(area - stated) / stated > 0.08) {
    warnings.push(`indoor room area ${area.toFixed(1)} m² differs from stated ${stated} m² by ${(((area - stated) / stated) * 100).toFixed(1)}%`);
  }

  for (const c of apartment.scaleChecks) {
    const measured = Math.hypot(c.to[0] - c.from[0], c.to[1] - c.from[1]);
    if (Math.abs(measured - c.expected) > c.tolerance) {
      warnings.push(`scale check "${c.label}": measured ${m(measured)}, expected ${m(c.expected)} (${(((measured - c.expected) / c.expected) * 100).toFixed(1)}% off)`);
    }
  }

  for (const f of apartment.fixtures) {
    if (!apartment.rooms.some((r) => pointInPolygon(f.position[0], f.position[1], r.polygon))) warnings.push(`fixture "${f.id}" is outside every room`);
  }

  return { apartment: errors.length ? undefined : apartment, errors, warnings };
}
