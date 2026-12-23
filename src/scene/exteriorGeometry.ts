import * as THREE from 'three';
import type { Surroundings } from '../apartment/schema.ts';
import { BAYS, STOREYS, random, type FacadeStyle } from './exteriorTextures.ts';

type XZ = [number, number];
type Landmark = Surroundings['landmarks'][number];

export interface ViewSite {
  /** Centre of the apartment on the plan. */
  cx: number;
  cz: number;
  floorElevation: number;
  northOffset: number;
}

/** Haze tiers: the share of each surface replaced by horizon light, standing in for aerial perspective. */
export const HAZE = { haze1: 0.07, haze2: 0.15, haze3: 0.27 } as const;
export type Layer = FacadeStyle | 'matte' | 'water' | 'lamps' | keyof typeof HAZE;

export interface Sign { geometry: THREE.BufferGeometry; text: string; color: string; wall: string }

/** Nothing may come closer to the middle of the apartment than this, measured on the ground. */
export const CLEARANCE = 40;
const NEAR = 700, SPAN = 900, FALLOFF = 2500;
/** Distant things are pulled in along the line of sight from the apartment, which looks identical and fits the far plane. */
export const compressDistance = (r: number) => (r <= NEAR ? r : NEAR + SPAN * (1 - Math.exp(-(r - NEAR) / FALLOFF)));

class Buffer {
  position: number[] = []; normal: number[] = []; uv: number[] = []; color: number[] = [];
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: THREE.Color) {
    this.position.push(x, y, z); this.normal.push(nx, ny, nz); this.uv.push(u, v); this.color.push(c.r, c.g, c.b, 1);
  }
  /** Flat triangle, wound counter-clockwise as seen from its front. */
  triangle(a: number[], b: number[], c: number[], color: THREE.Color) {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!, vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const n = Math.hypot(nx, ny, nz);
    if (n < 1e-9) return;
    nx /= n; ny /= n; nz /= n;
    for (const p of [a, b, c]) this.vertex(p[0]!, p[1]!, p[2]!, nx, ny, nz, p[0]! / 40, p[2]! / 40, color);
  }
  /** Horizontal triangle facing up, whatever order the corners come in. */
  flat(a: XZ, b: XZ, c: XZ, y: number, color: THREE.Color) {
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
    this.triangle([a[0], y, a[1]], up ? [b[0], y, b[1]] : [c[0], y, c[1]], up ? [c[0], y, c[1]] : [b[0], y, b[1]], color);
  }
  build(site: ViewSite, eye: number) {
    const p = new Float32Array(this.position);
    for (let i = 0; i < p.length; i += 3) {
      const dx = p[i]! - site.cx, dz = p[i + 2]! - site.cz, r = Math.hypot(dx, dz);
      if (r <= NEAR) continue;
      const s = compressDistance(r) / r;
      p[i] = site.cx + dx * s; p[i + 1] = eye + (p[i + 1]! - eye) * s; p[i + 2] = site.cz + dz * s;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.color), 4));
    g.computeBoundingSphere();
    return g;
  }
}

/** Footprints run so that the shoelace sum in (x, z) is positive; wall normals then point outward. */
function oriented(points: XZ[]) {
  let area = 0;
  points.forEach((a, i) => { const b = points[(i + 1) % points.length]!; area += a[0] * b[1] - b[0] * a[1]; });
  return area < 0 ? points.slice().reverse() : points;
}

interface Tiling { bay: number; storey: number; du: number; dv: number; ground: number }

function wall(buffer: Buffer, a: XZ, b: XZ, y0: number, y1: number, color: THREE.Color, tiling?: Tiling, from = 0, normals?: [XZ, XZ]) {
  const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
  if (length < 0.01) return;
  const flat: XZ = [dz / length, -dx / length];
  const [na, nb] = normals ?? [flat, flat];
  let ua = 0, ub = 0, v0 = 0, v1 = 0;
  if (tiling) {
    // A short wall on its own gets whole bays; runs of segments keep one continuous spacing.
    const span = from === 0 && !normals ? Math.max(1, Math.round(length / tiling.bay)) * tiling.bay : length;
    ua = from / (tiling.bay * BAYS) + tiling.du; ub = (from + span) / (tiling.bay * BAYS) + tiling.du;
    v0 = (y0 - tiling.ground) / (tiling.storey * STOREYS) + tiling.dv; v1 = (y1 - tiling.ground) / (tiling.storey * STOREYS) + tiling.dv;
  }
  const corner = (p: XZ, n: XZ, y: number, u: number, v: number) => buffer.vertex(p[0], y, p[1], n[0], 0, n[1], u, v, color);
  corner(a, na, y0, ua, v0); corner(a, na, y1, ua, v1); corner(b, nb, y1, ub, v1);
  corner(a, na, y0, ua, v0); corner(b, nb, y1, ub, v1); corner(b, nb, y0, ub, v0);
}

function cap(buffer: Buffer, footprint: XZ[], y: number, color: THREE.Color) {
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(footprint.map(([x, z]) => new THREE.Vector2(x, z)), [])) buffer.flat(footprint[i!]!, footprint[j!]!, footprint[k!]!, y, color);
}

/** Centre plus across (u) and toward-back (w) offsets along a heading. */
const frame = (x: number, z: number, angle: number) => {
  const ax = Math.cos(angle), az = Math.sin(angle);
  return (u: number, w: number): XZ => [x + ax * u - az * w, z + az * u + ax * w];
};
const rect = (at: (u: number, w: number) => XZ, w: number, d: number) => oriented([at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)]);

function box(buffer: Buffer, footprint: XZ[], y0: number, y1: number, color: THREE.Color, top = color) {
  footprint.forEach((a, i) => wall(buffer, a, footprint[(i + 1) % footprint.length]!, y0, y1, color));
  cap(buffer, footprint, y1, top);
}

const linear = (hex: string) => new THREE.Color(hex);
const tint = (c: THREE.Color, k: number) => c.clone().multiplyScalar(k);

function noise(x: number, y: number) {
  const hash = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}

const corners = (g: THREE.PolyhedronGeometry) => {
  const p = g.getAttribute('position');
  const out = Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)] as [number, number, number]);
  g.dispose();
  return out;
};
const ICO = corners(new THREE.IcosahedronGeometry(1, 0)), OCTA = corners(new THREE.OctahedronGeometry(1.15, 0));

/** A lumpy low-poly canopy with smooth-ish normals and a darker underside. */
function blob(buffer: Buffer, x: number, y: number, z: number, rx: number, ry: number, color: THREE.Color, turn: number, shape = ICO) {
  const c = Math.cos(turn), s = Math.sin(turn), shade = tint(color, 0.55);
  for (const [px, py, pz] of shape) {
    const lump = 0.82 + 0.36 * noise(px * 3 + turn * 5, pz * 3 + py * 2);
    const qx = px * c - pz * s, qz = px * s + pz * c;
    buffer.vertex(x + qx * rx * lump, y + py * ry * lump, z + qz * rx * lump, qx, py, qz, 0, 0, py < 0 ? shade : color);
  }
}

/** A tiny tetrahedron: a street or hillside lamp. */
function lamp(buffer: Buffer, x: number, y: number, z: number, s: number, color: THREE.Color) {
  const a = [x + s, y + s, z + s], b = [x - s, y - s, z + s], c = [x - s, y + s, z - s], d = [x + s, y - s, z - s];
  buffer.triangle(a, b, d, color); buffer.triangle(a, d, c, color); buffer.triangle(a, c, b, color); buffer.triangle(b, c, d, color);
}

export function buildSurroundings(surroundings: Surroundings, site: ViewSite) {
  const rnd = random(2024);
  const pick = <T,>(list: T[]) => list[Math.floor(rnd() * list.length)]!;
  const ground = -site.floorElevation, eye = 1.5;
  const layers = {} as Record<Layer, Buffer>;
  for (const k of ['grid', 'bands', 'fins', 'punched', 'matte', 'water', 'lamps', 'haze1', 'haze2', 'haze3'] as Layer[]) layers[k] = new Buffer();
  const { matte, water, lamps, haze1 } = layers;
  const signs: Sign[] = [];

  const heading = (bearing: number) => ((bearing - site.northOffset) * Math.PI) / 180;
  const polar = (bearing: number, distance: number): XZ => [site.cx + Math.sin(heading(bearing)) * distance, site.cz - Math.cos(heading(bearing)) * distance];
  const bearingOf = (x: number, z: number) => ((Math.atan2(x - site.cx, site.cz - z) * 180) / Math.PI + site.northOffset + 720) % 360;
  const distanceOf = (x: number, z: number) => Math.hypot(x - site.cx, z - site.cz);

  /** True inside any sector. The query point is warped by noise so edges wander. */
  const within = (areas: Surroundings['water'], x: number, z: number, warp: number) => {
    const wx = x + (noise(x / 70, z / 70) - 0.5) * warp + (noise(x / 23 + 9, z / 23) - 0.5) * warp * 0.35;
    const wz = z + (noise(x / 70 + 31, z / 70) - 0.5) * warp + (noise(x / 23, z / 23 + 9) - 0.5) * warp * 0.35;
    const b = bearingOf(wx, wz), d = distanceOf(wx, wz);
    return areas.some(({ bearings: [b0, b1], distances: [d0, d1] }) => d >= d0 && d <= d1 && ((b - b0 + 720) % 360) <= ((b1 - b0 + 720) % 360));
  };
  const isWater = (x: number, z: number) => within(surroundings.water, x, z, 70);
  const isShore = (x: number, z: number) => [[26, 0], [-26, 0], [0, 26], [0, -26]].some(([ox, oz]) => isWater(x + ox!, z + oz!));
  const isGreen = (x: number, z: number) => within(surroundings.parks, x, z, 45) || isShore(x, z);

  const landmarks = surroundings.landmarks.map((l) => {
    const distance = Math.max(l.distance, CLEARANCE + Math.hypot(l.width, l.depth) / 2);
    const [x, z] = polar(l.bearing, distance);
    const angle = heading(l.bearing + l.rotation);
    return { l, x, z, angle };
  });
  const onLandmark = (x: number, z: number, r: number) => landmarks.some((m) => {
    const c = Math.cos(m.angle), s = Math.sin(m.angle), dx = x - m.x, dz = z - m.z;
    return Math.abs(dx * c + dz * s) < m.l.width / 2 + r && Math.abs(-dx * s + dz * c) < m.l.depth / 2 + r;
  });

  const GREENS = ['#4c5f33', '#5c6e3a', '#3f5230', '#6b7446', '#56663f', '#7a7a48'].map(linear);
  const CARS = ['#e8e8e6', '#1d1f22', '#8c9097', '#b8bbc0', '#7a1f1f', '#23395d', '#d8d6cf'].map(linear);
  const tree = (buffer: Buffer, x: number, y: number, z: number, size: number) => blob(buffer, x, y + size * 0.85, z, size, size * (0.8 + rnd() * 0.5), pick(GREENS), rnd() * 6.28, distanceOf(x, z) < 420 ? ICO : OCTA);
  const car = (x: number, y: number, z: number, angle: number) => {
    const color = pick(CARS), at = frame(x, z, angle);
    box(matte, rect(at, 4.4, 1.9), y, y + 0.9, color);
    box(matte, rect((u, w) => at(u - 0.2, w), 2.3, 1.75), y + 0.9, y + 1.45, tint(color, 0.6));
  };

  // ---- Named buildings ----
  const tiling = (bay: number, storey: number): Tiling => ({ bay, storey, ground, du: Math.floor(rnd() * BAYS) / BAYS, dv: Math.floor(rnd() * STOREYS) / STOREYS });
  const STYLE: Record<Landmark['facade'], [FacadeStyle, number, number]> = {
    grid: ['grid', 3.3, 3.9], bands: ['bands', 3.2, 3.8], 'vertical-fins': ['fins', 2.4, 3.8], glass: ['bands', 2.8, 3.2], masonry: ['punched', 3.4, 3.6], brick: ['punched', 3, 3.3],
  };
  const gravel = linear('#a5a29a'), concrete = linear('#bdbab1'), metal = linear('#8d9194');
  const clutter = (at: (u: number, w: number) => XZ, w: number, d: number, y: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const u = (rnd() - 0.5) * w * 0.7, v = (rnd() - 0.5) * d * 0.7, s = 1.2 + rnd() * 2.6;
      box(matte, rect((a, b) => at(u + a, v + b), s, s * (0.5 + rnd())), y, y + 0.5 + rnd() * 1.4, pick([metal, concrete, gravel, linear('#6e7073')]));
    }
  };
  const prism = (buffer: Buffer, footprint: XZ[], y0: number, y1: number, color: THREE.Color, t: Tiling, smooth: boolean) => {
    let run = 0;
    const normals = footprint.map((a, i) => { const b = footprint[(i + 1) % footprint.length]!, n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / n, (a[0] - b[0]) / n] as XZ; });
    const blend = (i: number, j: number): XZ => {
      const a = normals[i]!, b = normals[(j + normals.length) % normals.length]!;
      if (a[0] * b[0] + a[1] * b[1] < 0.8) return a;
      const n = Math.hypot(a[0] + b[0], a[1] + b[1]);
      return [(a[0] + b[0]) / n, (a[1] + b[1]) / n];
    };
    footprint.forEach((a, i) => {
      const b = footprint[(i + 1) % footprint.length]!;
      wall(buffer, a, b, y0, y1, color, t, smooth ? run : 0, smooth ? [blend(i, i - 1), blend(i, i + 1)] : undefined);
      run += Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
  };

  for (const { l, x, z, angle } of landmarks) {
    const at = frame(x, z, angle), color = linear(l.color);
    const { width: w, depth: d } = l, top = ground + l.height;
    if (l.height < 3) {
      // Too low to be a building: a surface car park.
      cap(matte, rect(at, w, d), ground + 0.5, color);
      for (let u = -w / 2 + 3; u < w / 2 - 2; u += 3) for (const v of [-d * 0.36, -d * 0.1, d * 0.16, d * 0.4]) if (rnd() < 0.45) { const [px, pz] = at(u, v); car(px, ground + 0.5, pz, angle + Math.PI / 2); }
      for (let i = 0; i < 14; i++) { const [px, pz] = at((rnd() - 0.5) * w, (rnd() < 0.5 ? -0.5 : 0.5) * d + (rnd() - 0.5) * 3); tree(matte, px, ground, pz, 2 + rnd() * 1.5); }
      continue;
    }
    const [style, bay, storey] = STYLE[l.facade];
    const t = tiling(bay, storey);
    const buffer = layers[style];
    let roof: XZ[];
    const parapet = l.height > 40 ? 2.2 : 1;
    const solid = tint(color, 0.95);
    if (l.facade === 'vertical-fins') {
      // A gently curved slab with blank end walls.
      const n = 14, sag = w * 0.09;
      const bend = (u: number) => sag * ((2 * u) / w) ** 2 - sag / 2;
      const side = (v: number): XZ[] => Array.from({ length: n + 1 }, (_, i) => { const u = -w / 2 + (w * i) / n; return at(u, v - bend(u)); });
      const front = side(-d / 2), back = side(d / 2);
      roof = oriented([...front, ...back.slice().reverse()]);
      roof.forEach((a, i) => {
        const b = roof[(i + 1) % roof.length]!;
        const end = Math.hypot(b[0] - a[0], b[1] - a[1]) > d * 0.8 && d > w / n * 1.2;
        if (end) wall(matte, a, b, ground, top + parapet, linear('#dddbd4'));
        else wall(buffer, a, b, ground, top, color, t, (i % n) * (w / n), [[(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]), (a[0] - b[0]) / Math.hypot(b[0] - a[0], b[1] - a[1])], [(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]), (a[0] - b[0]) / Math.hypot(b[0] - a[0], b[1] - a[1])]]);
        if (!end) wall(matte, a, b, top, top + parapet, solid);
      });
    } else if (l.facade === 'bands' && l.height > 40) {
      // Rounded corners and a stepped crown.
      const rounded = (sw: number, sd: number) => {
        const r = Math.min(sw, sd) * 0.3, points: XZ[] = [];
        for (const [sx, sz, start] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const) {
          for (let i = 0; i <= 5; i++) { const a = ((start + i / 5) * Math.PI) / 2; points.push(at(sx * (sw / 2 - r) + Math.cos(a) * r, sz * (sd / 2 - r) + Math.sin(a) * r)); }
        }
        return oriented(points);
      };
      const lower = rounded(w, d), step = top - 9;
      prism(buffer, lower, ground, step, color, t, true);
      cap(matte, lower, step, gravel);
      roof = rounded(w * 0.82, d * 0.82);
      prism(buffer, roof, step, top, color, t, true);
      roof.forEach((a, i) => wall(matte, a, roof[(i + 1) % roof.length]!, top, top + parapet, solid));
    } else {
      roof = rect(at, w, d);
      // A plain crown band above the last storey, which is where signs go.
      const crown = l.sign ? 7 : parapet;
      prism(buffer, roof, ground, top - (l.sign ? crown - parapet : 0), color, t, false);
      roof.forEach((a, i) => wall(matte, a, roof[(i + 1) % roof.length]!, top - (l.sign ? crown - parapet : 0), top + parapet, solid));
    }
    cap(matte, roof, top, l.roof === 'garden' ? linear('#9a9484') : l.roof === 'solar' ? linear('#b4b2aa') : gravel);
    // Parapet inner faces.
    if (l.facade !== 'vertical-fins') roof.forEach((a, i) => wall(matte, roof[(i + 1) % roof.length]!, a, top, top + parapet, tint(concrete, 0.8)));

    if (l.roof === 'solar') {
      for (let v = -d * 0.36; v < d * 0.3; v += 3.4) for (let u = -w * 0.34; u < w * 0.3; u += 6.2) {
        const a = at(u, v), b = at(u + 6, v), c = at(u + 6, v + 2.8), e = at(u, v + 2.8), blue = tint(linear('#3f78b8'), 0.9 + rnd() * 0.2);
        matte.flat(a, b, c, top + 0.7, blue); matte.flat(a, c, e, top + 0.7, blue);
      }
      clutter(frame(...at(0, d * 0.4), angle), w, d * 0.2, top, 6);
    } else if (l.roof === 'garden') {
      const pond: XZ[] = Array.from({ length: 18 }, (_, i) => { const a = (i / 18) * 6.283, r = 0.75 + 0.5 * noise(i * 0.9, 3); return at(w * 0.12 + Math.cos(a) * w * 0.17 * r, Math.sin(a) * d * 0.13 * r); });
      cap(water, pond, top + 0.4, linear('#ffffff'));
      for (let i = 0; i < 260; i++) {
        const u = (rnd() - 0.5) * w * 0.9, v = (rnd() - 0.5) * d * 0.9;
        if (((u - w * 0.12) / (w * 0.2)) ** 2 + (v / (d * 0.16)) ** 2 < 1 || noise(u / 9, v / 9) < 0.42) continue;
        const [px, pz] = at(u, v);
        tree(matte, px, top - 0.4, pz, 1 + rnd() * 2);
      }
    } else if (l.height > 40) {
      const plant = rect((a, b) => at(a + w * 0.06, b + d * 0.05), w * 0.45, d * 0.45);
      box(matte, plant, top, top + 5.5, tint(color, 0.85), gravel);
      clutter(at, w, d, top, 9);
      if (l.sign) {
        // Lattice mast.
        const m = frame(...at(-w * 0.22, -d * 0.3), angle);
        for (const [u, v] of [[-1.6, -1.6], [1.6, -1.6], [1.6, 1.6], [-1.6, 1.6]] as const) box(matte, rect((a, b) => m(u + a, v + b), 0.28, 0.28), top, top + 16, metal);
        for (let h = 3; h <= 16; h += 3.2) for (const v of [-1.6, 1.6]) { box(matte, rect((a, b) => m(a, v + b), 3.4, 0.2), top + h, top + h + 0.2, metal); box(matte, rect((a, b) => m(v + a, b), 0.2, 3.4), top + h, top + h + 0.2, metal); }
      }
    } else clutter(at, w, d, top, 10);

    if (l.sign) {
      // The face that looks most directly back at the apartment.
      let best = 0, score = -Infinity;
      roof.forEach((a, i) => {
        const b = roof[(i + 1) % roof.length]!;
        const s = ((b[1] - a[1]) * (site.cx - a[0]) - (b[0] - a[0]) * (site.cz - a[1])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
        if (s > score) { score = s; best = i; }
      });
      const a = roof[best]!, b = roof[(best + 1) % roof.length]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n: XZ = [(b[1] - a[1]) / length, (a[0] - b[0]) / length];
      const half = Math.min(length * 0.9, 34) / 2, mx = (a[0] + b[0]) / 2 + n[0] * 0.4, mz = (a[1] + b[1]) / 2 + n[1] * 0.4;
      const along: XZ = [(a[0] - b[0]) / length, (a[1] - b[1]) / length];
      const buffer = new Buffer();
      const corner = (s: number, y: number) => buffer.vertex(mx + along[0] * half * s, y, mz + along[1] * half * s, n[0], 0, n[1], (s + 1) / 2, y > top - 2 ? 1 : 0, linear('#ffffff'));
      const y1 = top + 0.3, y0 = y1 - half * 2 / 8;
      // u runs to the viewer's right, from b toward a.
      corner(1, y0); corner(1, y1); corner(-1, y1);
      corner(1, y0); corner(-1, y1); corner(-1, y0);
      signs.push({ geometry: buffer.build(site, eye), text: l.sign.text, color: l.sign.color, wall: l.color });
    }
  }

  // ---- Ground: one polar mesh, so land, park and water never overlap ----
  const radii = [0];
  const far = Math.max(2500, ...surroundings.hills.map((h) => h.distance * 1.05));
  while (radii.at(-1)! < far) { const r = radii.at(-1)!; radii.push(r + Math.max(12, r * (r < 1800 ? 0.035 : 0.14))); }
  const SEGMENTS = 190;
  const paving = ['#8f8b83', '#99948a', '#86847f', '#a19b8f', '#8b8780'].map(linear), grass = ['#66703f', '#5a6838', '#77764a', '#828058'].map(linear), mud = linear('#9b8f72');
  const tier = (d: number) => (d < 900 ? matte : d < 2700 ? haze1 : d < 4800 ? layers.haze2 : layers.haze3);
  for (let i = 0; i < radii.length - 1; i++) for (let j = 0; j < SEGMENTS; j++) {
    const corner = (ri: number, s: number) => polar((s / SEGMENTS) * 360, radii[ri]!);
    const a = corner(i, j), b = corner(i + 1, j), c = corner(i + 1, j + 1), d = corner(i, j + 1);
    for (const tri of [[a, b, c], [a, c, d]] as XZ[][]) {
      const x = (tri[0]![0] + tri[1]![0] + tri[2]![0]) / 3, z = (tri[0]![1] + tri[1]![1] + tri[2]![1]) / 3, r = distanceOf(x, z);
      const draw = (buffer: Buffer, color: THREE.Color) => buffer.flat(tri[0]!, tri[1]!, tri[2]!, ground, color);
      if (r < 2600 && isWater(x, z)) draw(water, linear('#ffffff'));
      else if (r < 1800 && isGreen(x, z)) draw(tier(r), isShore(x, z) && noise(x / 8, z / 8) > 0.66 ? mud : grass[Math.floor(noise(x / 40, z / 40) * 3.99)]!);
      else if (r < 900) draw(matte, paving[Math.floor(noise(x / 35, z / 35) * 4.99)]!);
      else draw(tier(r), (noise(x / 130, z / 130) > 0.5 ? grass : paving)[Math.floor(noise(x / 55, z / 55) * 3.99)]!);
    }
  }

  // ---- Streets, cars, street trees and lamps ----
  const grid = heading(surroundings.streetGrid) - Math.PI / 2;
  const onGrid = frame(site.cx, site.cz, grid);
  // Blocks measured from the apartment: u runs along the main streets, w across them (negative is to their left).
  const PITCH_U = 112, PITCH_W = 92, OFFSET_U = 14, OFFSET_W = -68, ROAD = 17, REACH = Math.min(surroundings.cityRadius, 750);
  const asphalt = linear('#606266'), kerb = linear('#b4b0a6'), paint = linear('#d8d6cc'), yellow = linear('#c9a63b');
  const sodium = linear('#ffb45c'), cool = linear('#dfe8ff');
  const strip = (p: (s: number, o: number) => XZ, s0: number, s1: number, o0: number, o1: number, y: number, color: THREE.Color) => {
    matte.flat(p(s0, o0), p(s1, o0), p(s1, o1), y, color); matte.flat(p(s0, o0), p(s1, o1), p(s0, o1), y, color);
  };
  for (const vertical of [false, true]) {
    const pitch = vertical ? PITCH_U : PITCH_W, offset = vertical ? OFFSET_U : OFFSET_W;
    for (let k = -9; k <= 9; k++) {
      const line = offset + k * pitch;
      if (Math.abs(line) > REACH) continue;
      const p = (s: number, o: number) => (vertical ? onGrid(line + o, s) : onGrid(s, line + o));
      // Crossing roads are drawn slightly lower so the two never share a depth.
      const y = ground + (vertical ? 0.55 : 0.85);
      const angle = grid + (vertical ? Math.PI / 2 : 0);
      for (let s = -REACH; s < REACH; s += 14) {
        const [mx, mz] = p(s + 7, 0), r = distanceOf(mx, mz);
        if (r > REACH || isWater(mx, mz) || within(surroundings.parks, mx, mz, 45) || onLandmark(mx, mz, 1)) continue;
        strip(p, s, s + 14, -ROAD / 2, ROAD / 2, y, asphalt);
        strip(p, s, s + 14, -ROAD / 2 - 3.5, -ROAD / 2, y, kerb); strip(p, s, s + 14, ROAD / 2, ROAD / 2 + 3.5, y, kerb);
        if (r < 450) {
          for (const o of [-0.35, 0.2]) strip(p, s, s + 14, o, o + 0.15, y + 0.3, yellow);
          for (const o of [-4.3, 4.15]) strip(p, s + 2, s + 7, o, o + 0.15, y + 0.3, paint);
          const other = vertical ? OFFSET_W : OFFSET_U, step = vertical ? PITCH_W : PITCH_U;
          const phase = ((((s - other) % step) + step) % step);
          if (phase < 14) for (let o = -ROAD / 2 + 1; o < ROAD / 2 - 1; o += 1.9) strip(p, s - phase + ROAD / 2 + 0.6, s - phase + ROAD / 2 + 3.6, o, o + 0.8, y + 0.35, paint);
        }
        if (r < 520) for (const side of [-1, 1]) {
          if (rnd() < 0.34) { const [px, pz] = p(s + rnd() * 14, side * (ROAD / 2 - 1.2)); car(px, y, pz, angle); }
          if (rnd() < 0.09) { const [px, pz] = p(s + rnd() * 14, side * 2.3); car(px, y, pz, angle); }
          if (rnd() < 0.45) { const [px, pz] = p(s + 3 + rnd() * 8, side * (ROAD / 2 + 2)); if (distanceOf(px, pz) > 20) tree(matte, px, y, pz, 1.6 + rnd() * 1.6); }
        }
        const side = Math.round(s / 14) % 2 ? 1 : -1;
        const [lx, lz] = p(s + 4, side * (ROAD / 2 + 0.5));
        lamp(lamps, lx, ground + 8, lz, 0.2 + r / 1600, rnd() < 0.8 ? sodium : cool);
      }
    }
  }

  // ---- Unnamed buildings ----
  if (surroundings.cityHeight > 0) {
    const WALLS = ['#d9d3c4', '#c8bba3', '#b89a80', '#a2644c', '#e4e1da', '#b9bbb8', '#8f9498', '#cdb693', '#9c7b62', '#d3c9b8', '#76818a', '#c4a58f'].map(linear);
    const ROOFS = ['#bfbcb4', '#a9a69e', '#8f8d88', '#c6c3ba', '#77726b', '#b3a892', '#9a6d5a', '#6c6e70'].map(linear);
    const R = surroundings.cityRadius, ku = Math.ceil(R / PITCH_U) + 1, kw = Math.ceil(R / PITCH_W) + 1;
    for (let i = -ku; i <= ku; i++) for (let j = -kw; j <= kw; j++) {
      const u0 = OFFSET_U + i * PITCH_U + ROAD / 2 + 4, w0 = OFFSET_W + j * PITCH_W + ROAD / 2 + 4;
      const bw = PITCH_U - ROAD - 8, bd = PITCH_W - ROAD - 8;
      const nu = 2 + Math.floor(rnd() * 3), nw = 1 + Math.floor(rnd() * 2.2);
      for (let a = 0; a < nu; a++) for (let b = 0; b < nw; b++) {
        const w = bw / nu - rnd() * 3 - 1, d = bd / nw - rnd() * 5 - 1;
        const u = u0 + ((a + 0.5) * bw) / nu, v = w0 + ((b + 0.5) * bd) / nw;
        const [x, z] = onGrid(u, v), r = distanceOf(x, z), half = Math.max(w, d) / 2;
        const skip = rnd();
        if (r > R || r < CLEARANCE + half || onLandmark(x, z, half * 0.7) || isWater(x, z) || isGreen(x, z) || isWater(x + half, z) || isWater(x - half, z)) continue;
        const at = frame(x, z, grid);
        if (skip < 0.09) {
          for (let c = 0; c < 9; c++) if (rnd() < 0.6 && r < 550) { const [px, pz] = at(((c % 5) - 2) * 3.1, c < 5 ? -3 : 4); car(px, ground + 0.3, pz, grid + Math.PI / 2); }
          for (let c = 0; c < 4; c++) { const [px, pz] = at((rnd() - 0.5) * w, (rnd() - 0.5) * d); tree(matte, px, ground, pz, 2 + rnd() * 2); }
          continue;
        }
        const tall = rnd() < 0.05 && r > 190;
        // Keep the foreground low so it never walls off the view.
        const h = Math.min(r < 260 ? 20 : 80, surroundings.cityHeight * (tall ? 2.4 + rnd() * 2 : 0.45 + rnd() * rnd() * 1.5));
        const color = pick(WALLS), roofColor = pick(ROOFS), top = ground + h;
        const style: FacadeStyle = tall ? pick(['grid', 'bands', 'punched']) : h > 24 ? pick(['punched', 'bands', 'grid']) : 'punched';
        const footprint = rect(at, w, d);
        prism(layers[style], footprint, ground, top, color, tiling(3 + rnd(), 3.2 + rnd() * 0.5), false);
        cap(matte, footprint, top, roofColor);
        if (r > 650) continue;
        footprint.forEach((p, k) => {
          const q = footprint[(k + 1) % 4]!;
          wall(matte, p, q, top, top + 0.9, tint(color, 0.95)); wall(matte, q, p, top, top + 0.9, tint(color, 0.7));
        });
        if (rnd() < 0.16) for (let s = -d * 0.35; s < d * 0.3; s += 2.6) {
          const blue = linear('#31445f');
          matte.flat(at(-w * 0.35, s), at(w * 0.35, s), at(w * 0.35, s + 1.8), top + 0.5, blue); matte.flat(at(-w * 0.35, s), at(w * 0.35, s + 1.8), at(-w * 0.35, s + 1.8), top + 0.5, blue);
        } else clutter(at, w, d, top, r < 320 ? 4 + Math.floor(rnd() * 6) : 2);
        if (rnd() < 0.35 && h > 12) box(matte, rect((p, q) => at(p + w * 0.2, q + d * 0.15), 4.5, 4), top, top + 3.2, tint(color, 0.8), gravel);
      }
    }
  }

  // ---- Park and lakeside trees ----
  for (const park of surroundings.parks) {
    const span = (park.bearings[1] - park.bearings[0] + 360) % 360, [d0, d1] = park.distances;
    const count = Math.min(1100, Math.round((((span * Math.PI) / 180) * (d1 * d1 - d0 * d0)) / 2 / 150));
    for (let i = 0; i < count; i++) {
      const b = park.bearings[0] + rnd() * span, d = Math.sqrt(d0 * d0 + rnd() * (d1 * d1 - d0 * d0));
      const [x, z] = polar(b, d);
      if (noise(x / 28, z / 28) < 0.38 || isWater(x, z) || onLandmark(x, z, 3) || d < CLEARANCE + 6) continue;
      tree(tier(d), x, ground - 0.5, z, 2.5 + rnd() * rnd() * 4.5);
    }
  }
  for (let i = 0; i < 9000; i++) {
    // Shoreline planting.
    if (!surroundings.water.length) break;
    const area = pick(surroundings.water);
    const b = area.bearings[0] - 4 + rnd() * (((area.bearings[1] - area.bearings[0] + 360) % 360) + 8), d = area.distances[0] - 40 + rnd() * (area.distances[1] - area.distances[0] + 80);
    const [x, z] = polar(b, d);
    if (d > CLEARANCE + 10 && !isWater(x, z) && isShore(x, z) && rnd() < 0.6 && !onLandmark(x, z, 3)) tree(tier(d), x, ground - 0.5, z, 2 + rnd() * 3);
  }

  // ---- The residential carpet out to the hills ----
  const HOUSES = ['#e3ded2', '#cfc4b0', '#b98e78', '#d8d8d4', '#a7b0b5', '#d9c79f', '#8e6f5e'].map(linear);
  const houseRoofs = ['#8d8781', '#a5705c', '#6f7072', '#b8b4aa'].map(linear);
  const inner = Math.min(surroundings.cityRadius, 1500);
  for (let i = 0; i < 4200; i++) {
    const d = Math.sqrt(inner * inner + rnd() * (2700 * 2700 - inner * inner)), [x, z] = polar(rnd() * 360, d);
    if (isWater(x, z)) continue;
    if (i % 2 || isGreen(x, z) || noise(x / 150, z / 150) > 0.62) { blob(haze1, x, ground + 3, z, 5 + rnd() * 9, 3 + rnd() * 4, pick(GREENS), rnd() * 6, OCTA); continue; }
    const big = rnd() < 0.04, w = big ? 30 + rnd() * 30 : 9 + rnd() * 14, h = big ? 14 + rnd() * 22 : 5 + rnd() * 7;
    const footprint = rect(frame(x, z, grid + (rnd() < 0.3 ? 0.5 : 0)), w, w * (0.5 + rnd() * 0.5));
    box(haze1, footprint, ground, ground + h, pick(HOUSES), pick(houseRoofs));
    if (i % 6 === 0) lamp(lamps, x, ground + h + 1, z, 0.5 + d / 1500, sodium);
  }

  // ---- Hills ----
  for (const [index, hill] of surroundings.hills.entries()) {
    const [b0, b1] = hill.bearings, span = (b1 - b0 + 360) % 360, n = Math.max(8, Math.ceil(span / 0.35));
    const buffer = hill.distance < 2700 ? haze1 : hill.distance < 6800 ? layers.haze2 : layers.haze3;
    const base = linear(hill.color), dry = linear('#9a875c'), dark = tint(base, 0.45);
    const rows: Array<[number, number]> = [[0.66, 0], [0.71, 0.1], [0.76, 0.22], [0.8, 0.33], [0.84, 0.45], [0.88, 0.6], [0.92, 0.74], [0.96, 0.9], [1, 1], [1.05, 0]];
    const point = (i: number, row: number) => {
      const b = b0 + (span * i) / n, [f, p] = rows[row]!;
      const taper = Math.min(1, Math.min(i, n - i) / (n * 0.14)) ** 0.7;
      const profile = 0.66 + 0.34 * noise(b / 11 + index * 7, 1) + 0.14 * (noise(b / 3.3, index + 3) - 0.5);
      // Tree-line raggedness on the upper slopes.
      const rag = p > 0.3 ? (noise(b * 1.9, row * 7 + index) - 0.5) * 16 + (noise(b * 6.1, row) - 0.5) * 8 : 0;
      const spur = p > 0 && p < 1 ? (noise(b / 5 + row * 0.5, 9) - 0.5) * 0.14 : 0;
      const [x, z] = polar(b, hill.distance * (f + spur * 0.3));
      return [x, ground + Math.max(0, hill.height * (p + spur) * profile * taper + rag * taper), z];
    };
    // Colour varies smoothly over the ground, not per facet.
    const colour = (i: number, row: number) => {
      const b = b0 + (span * i) / n;
      const grassland = Math.max(0, noise(b / 7 + index * 3, row * 0.45) - 0.55) * 1.8;
      return base.clone().lerp(dark, noise(b / 2.1, row * 0.9 + index)).lerp(dry, grassland);
    };
    const vertex = (i: number, row: number) => {
      const p = point(i, row);
      buffer.vertex(p[0]!, p[1]!, p[2]!, -(p[0]! - site.cx) / hill.distance * 0.6, 0.8, -(p[2]! - site.cz) / hill.distance * 0.6, 0, 0, colour(i, row));
    };
    for (let i = 0; i < n; i++) for (let row = 0; row < rows.length - 1; row++) {
      // Seen from inside the ring, so wind toward the apartment.
      vertex(i, row); vertex(i + 1, row); vertex(i + 1, row + 1);
      vertex(i, row); vertex(i + 1, row + 1); vertex(i, row + 1);
    }
    // Woodland clumps break up the slopes and the skyline.
    for (let i = 0; i < span * 7; i++) {
      const k = Math.floor(rnd() * n), row = 1 + Math.floor(rnd() * 8), p = point(k, row);
      if (p[1]! < ground + 8 || noise(k / 17, row * 0.7 + index) < 0.4) continue;
      const s = hill.distance * (0.0022 + rnd() * 0.0028);
      blob(buffer, p[0]!, p[1]!, p[2]!, s * 1.5, s * 0.8, tint(base, 0.38 + rnd() * 0.3), rnd() * 6, OCTA);
    }
    // Houses and lights scattered up the slopes.
    for (let i = 0; i < span * 9; i++) {
      const k = Math.floor(rnd() * n), row = Math.floor(rnd() * rnd() * 6);
      const a = point(k, row), b = point(k, row + 1), t = rnd();
      const x = a[0]! + (b[0]! - a[0]!) * t, y = a[1]! + (b[1]! - a[1]!) * t, z = a[2]! + (b[2]! - a[2]!) * t;
      if (y < ground + 4) continue;
      const s = 4 + rnd() * 7;
      if (noise(x / 260, z / 260) > 0.42) box(buffer, rect(frame(x, z, rnd() * 3), s * 1.5, s), y - 2, y + s * 0.45, pick(HOUSES), pick(houseRoofs));
      else blob(buffer, x, y + 2, z, s * 1.6, s, dark, rnd() * 6, OCTA);
      if (rnd() < 0.3) lamp(lamps, x, y + s, z, 1.6 + rnd() * 1.6, sodium);
    }
  }

  const geometries = Object.fromEntries(Object.entries(layers).map(([k, b]) => [k, b.build(site, eye)])) as Record<Layer, THREE.BufferGeometry>;
  return { layers: geometries, signs };
}
