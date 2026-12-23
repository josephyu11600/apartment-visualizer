/** Geometry helpers. Everything comes out non-indexed with position/normal/uv (UVs in metres), so parts merge by material. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];
type Geo = THREE.BufferGeometry;

/** Box-project UVs in metres. u follows the longer in-plane axis of the part, so grain runs along boards. */
export function metreUVs(source: Geo): Geo {
  const g = source.index ? source.toNonIndexed() : source;
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
  const p = g.getAttribute('position');
  const uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.subVectors(c, b).cross(e.subVectors(a, b));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    let [u, v] = ax >= ay && ax >= az ? [2, 1] : ay >= az ? [0, 2] : [0, 1];
    if (size[v] > size[u]) [u, v] = [v, u];
    [a, b, c].forEach((q, k) => {
      uv[(i + k) * 2] = q.getComponent(u);
      uv[(i + k) * 2 + 1] = q.getComponent(v);
    });
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Deterministic pseudo-random numbers, so a rebuild looks the same. */
export function rng(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

function lattice(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in -1..1. */
export function noise(x: number, y: number, z = 0): number {
  const p = [x, y, z], i = p.map(Math.floor), f = p.map((v, k) => { const t = v - i[k]; return t * t * (3 - 2 * t); });
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const o = [c & 1, (c >> 1) & 1, c >> 2];
    sum += lattice(i[0] + o[0], i[1] + o[1], i[2] + o[2]) * o.reduce((w, b, k) => w * (b ? f[k] : 1 - f[k]), 1);
  }
  return sum * 2 - 1;
}

/**
 * Non-indexed copy without zero-area triangles (lathe poles, collapsed caps), every normal unit length.
 * The path tracer turns a single zero or NaN normal into a white frame.
 */
export function clean(source: Geo): Geo {
  const g = source.index ? source.toNonIndexed() : source;
  const names = Object.keys(g.attributes);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const out = names.map(() => [] as number[]);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), face = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    face.subVectors(c, b).cross(a.sub(b));
    const area = face.length();
    if (!(area > 1e-12)) continue;
    face.divideScalar(area);
    for (let k = i; k < i + 3; k++) {
      names.forEach((name, j) => {
        const attribute = g.getAttribute(name);
        if (name === 'normal') {
          n.fromBufferAttribute(nor, k);
          if (!(n.lengthSq() > 0.25)) n.copy(face);
          out[j].push(...n.normalize().toArray());
        } else for (let m = 0; m < attribute.itemSize; m++) out[j].push(attribute.getComponent(k, m));
      });
    }
  }
  const result = new THREE.BufferGeometry();
  names.forEach((name, j) => result.setAttribute(name, new THREE.Float32BufferAttribute(out[j], g.getAttribute(name).itemSize)));
  return result;
}

/** Rounded-edge box (bevelled joinery). */
export function box(w: number, h: number, d: number, r = 0.004, segments = 3): Geo {
  return metreUVs(new RoundedBoxGeometry(w, h, d, segments, Math.min(r, w / 2.01, h / 2.01, d / 2.01)));
}

/** Weld, recompute smooth normals, then project UVs. */
export function smooth(g: Geo): Geo {
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const welded = mergeVertices(g, 1e-5);
  welded.computeVertexNormals();
  return metreUVs(welded);
}

export interface Soft {
  geometry: Geo;
  /** Piping cords along the top and bottom (±y) edges. */
  piping: Geo[];
}

/**
 * Upholstered slab: rounded box with a crowned (+y) face, filling w×h×d.
 * `puff` swells the four sides, `wrinkle` is the depth of the creases in the cloth.
 */
export function soft(w: number, h: number, d: number, r: number, crown = 0, pipe = 0, seg = 12,
  { puff = 0, wrinkle = 0, seed = 1 }: { puff?: number; wrinkle?: number; seed?: number } = {}): Soft {
  const under = crown * 0.25;
  const body = h - crown - under;
  const half = [w / 2 - puff, body / 2, d / 2 - puff];
  const rad = Math.min(r, ...half.map((v) => v * 0.98));
  const C = 4;
  /** Grid line positions: C segments across each rounded zone, `flat` across the middle. */
  const lines = (a: number, flat: number) => {
    const inner = a - rad;
    const out: number[] = [];
    for (let i = C; i > 0; i--) out.push(-inner - rad * Math.tan((Math.PI / 4) * (i / C)));
    for (let i = 0; i <= flat; i++) out.push(-inner + (2 * inner * i) / flat);
    for (let i = 1; i <= C; i++) out.push(inner + rad * Math.tan((Math.PI / 4) * (i / C)));
    return out;
  };
  const axes = [lines(half[0], seg), lines(half[1], 4), lines(half[2], seg)];
  const n = axes.map((l) => l.length - 1);
  const core = (q: V3): V3 => q.map((v, i) => Math.max(rad - half[i], Math.min(half[i] - rad, v))) as V3;
  /** A point on the rounded box → the stuffed, slightly uneven surface. */
  const stuff = (p: V3): V3 => {
    const k = p.map((v, i) => Math.min(1, Math.abs(v / half[i])));
    const bulge = (1 - k[0] ** 2) * (1 - k[2] ** 2);
    const t = p[1] / half[1];
    const out: V3 = [...p];
    out[1] += (t > 0 ? crown * t * bulge : under * t * bulge) - (crown - under) / 2;
    for (const i of [0, 2]) out[i] += Math.sign(p[i]) * puff * k[i] ** 4 * (1 - k[1] ** 2) * (1 - k[2 - i] ** 2);
    if (wrinkle > 0) {
      // creases run in from the edges, the middle stays taut
      const edge = 0.35 + 0.65 * Math.max(k[0], k[2]) ** 3;
      const lumps = noise(p[0] * 7 + seed * 5.3, p[2] * 7, seed) * 0.7 + noise(p[0] * 19, p[2] * 23 + seed, p[1] * 11) * 0.3;
      out[1] += wrinkle * edge * lumps * Math.sign(p[1]);
    }
    return out;
  };
  const g = new THREE.BoxGeometry(1, 1, 1, n[0], n[1], n[2]);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const q = [0, 1, 2].map((k) => axes[k][Math.round((pos.getComponent(i, k) + 0.5) * n[k])]) as V3;
    const c = core(q);
    const dir = q.map((v, k) => v - c[k]);
    const len = Math.hypot(...dir) || 1;
    pos.setXYZ(i, ...stuff(c.map((v, k) => v + (dir[k] / len) * rad) as V3));
  }
  const piping: Geo[] = [];
  if (pipe > 0) {
    // the 45° line of the rounded edge: a rounded rectangle, corners as true arcs
    const k = rad * Math.SQRT1_2;
    const [cx, cy, cz] = half.map((v) => v - rad);
    for (const side of [1, -1]) {
      const loop: V3[] = [];
      for (const [sx, sz, from] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) {
        for (let i = 0; i <= 6; i++) {
          const a = (from + i / 6) * (Math.PI / 2);
          loop.push([sx * cx + Math.cos(a) * k, side * (cy + k), sz * cz + Math.sin(a) * k]);
        }
        // points along the following straight side, so the cord stays on the crown
        const end: V3 = loop[loop.length - 1];
        const next: V3 = sx === sz ? [-end[0], end[1], end[2]] : [end[0], end[1], -end[2]];
        for (let i = 1; i < 8; i++) loop.push(end.map((v, j) => v + ((next[j] - v) * i) / 8) as V3);
      }
      piping.push(tube(loop.map(stuff), pipe, true, 96, 4, 'centripetal'));
    }
  }
  return { geometry: smooth(g), piping };
}

/** Loose pillow lying flat: seamed edge, plump middle, creased and a little uneven. Fills about w×h×d. */
export function pillow(w: number, h: number, d: number, seed = 1): Soft {
  const N = 24;
  const rand = rng(seed * 101);
  const dent = [rand() - 0.5, rand() - 0.5];
  const at = (s: number, t: number, side: number): V3 => {
    // edges draw in between the corners, which stay as soft ears
    const x = s * (w / 2) * (1 - 0.075 * (1 - s * s) * t ** 4);
    const z = t * (d / 2) * (1 - 0.09 * (1 - t * t) * s ** 4);
    const fill = Math.max(0, (1 - s ** 2) * (1 - t ** 2)) ** 0.55;
    const sag = 0.22 * Math.exp(-((s - dent[0]) ** 2 + (t - dent[1]) ** 2) * 5);
    const rim = Math.min(1, fill * 2.5);
    const crease = noise(s * 3.1 + seed, t * 3.1, side) * 0.14 + noise(s * 8 + t * 3, t * 8 - s * 2, seed + side) * 0.06;
    return [x, side * (h / 2) * (fill * (1 - (side > 0 ? sag : 0)) + crease * rim), z];
  };
  const sheet = (side: number) => grid(N, N, (i, j) => at((i / N) * 2 - 1, ((side > 0 ? j : N - j) / N) * -2 + 1, side));
  const g = mergeGeometries([sheet(1), sheet(-1)])!;
  const loop: V3[] = [];
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]].map((c, i, l) => [c, l[(i + 1) % 4]])) {
    for (let i = 0; i < 16; i++) {
      const p = at(a[0] + ((b[0] - a[0]) * i) / 16, a[1] + ((b[1] - a[1]) * i) / 16, 1);
      loop.push([p[0] * 0.995, 0, p[2] * 0.995]);
    }
  }
  return { geometry: smooth(g), piping: [tube(loop, Math.min(0.0025, h / 20), true, 96, 5, 'centripetal')] };
}

/**
 * Round member swept along a smooth path with a varying radius, with domed end caps.
 * `radii` are spread evenly along the path.
 */
export function taper(points: V3[], radii: number[], segments = 32, radial = 14): Geo {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  const frames = curve.computeFrenetFrames(segments, false);
  const radius = (t: number) => {
    const x = t * (radii.length - 1), i = Math.min(radii.length - 2, Math.floor(x));
    return radii[i] + (radii[i + 1] - radii[i]) * (x - i);
  };
  const q = new THREE.Vector3();
  const rings = segments + 3; // one collapsed ring at each end
  return metreUVs(grid(radial, rings - 1, (i, j) => {
    const k = Math.max(0, Math.min(segments, j - 1));
    const t = k / segments, r = j === 0 || j === rings - 1 ? 0 : radius(t), a = (i / radial) * Math.PI * 2;
    curve.getPointAt(t, q);
    q.addScaledVector(frames.normals[k], Math.cos(a) * r).addScaledVector(frames.binormals[k], Math.sin(a) * r);
    return q.toArray() as V3;
  }));
}

/** Indexed (nu+1)×(nv+1) sheet; front face is along du × dv. */
export function grid(nu: number, nv: number, f: (i: number, j: number) => V3): Geo {
  const position: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) position.push(...f(i, j));
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function sheet(nu: number, nv: number, f: (i: number, j: number) => V3): Geo {
  return metreUVs(grid(nu, nv, f));
}

export function tube(points: V3[], radius: number, closed = false, segments = 48, radial = 8, curveType: THREE.CurveType = 'centripetal'): Geo {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, curveType);
  return metreUVs(new THREE.TubeGeometry(curve, segments, radius, radial, closed));
}

/** Surface of revolution about +y; profile is [radius, y] from bottom to top along the outside. */
export function lathe(profile: [number, number][], segments = 48): Geo {
  return metreUVs(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments));
}

/** A smooth curve through profile points, for turned and thrown shapes. */
export function spline(points: [number, number][], samples = 32): [number, number][] {
  return new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(samples).map((v) => [Math.max(0, v.x), v.y]);
}

/** Solid disc/cylinder from y=0 to h with eased edges. */
export function disc(r: number, h: number, ease = 0.004, segments = 64): Geo {
  const e = Math.min(ease, h / 2.2, r / 2);
  const corner = (cy: number, from: number): [number, number][] =>
    [0, 1, 2, 3, 4, 5].map((i) => {
      const a = from + (i / 5) * (Math.PI / 2);
      return [r - e + e * Math.cos(a), cy + e * Math.sin(a)];
    });
  return lathe([[0, 0], [r - e * 1.6, 0], ...corner(e, -Math.PI / 2), ...corner(h - e, 0), [r - e * 1.6, h], [0, h]], segments);
}

/** Tapered round member between two points with level end faces (legs, posts, stems). */
export function leg(bottom: V3, top: V3, rBottom: number, rTop = rBottom, segments = 16): Geo {
  const h = top[1] - bottom[1];
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, segments, 1);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / h + 0.5;
    p.setXYZ(i,
      p.getX(i) + bottom[0] + (top[0] - bottom[0]) * t,
      bottom[1] + h * t,
      p.getZ(i) + bottom[2] + (top[2] - bottom[2]) * t);
    n.setXYZ(i, n.getX(i), n.getY(i), n.getZ(i));
  }
  return metreUVs(g);
}

/** Translate so the chosen side of the bounds (-1 min, 0 centre, 1 max; null = leave) lands on `to`. */
export function anchor(g: Geo, side: [number | null, number | null, number | null], to: V3): Geo {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  const d = side.map((s, i) => {
    if (s === null) return 0;
    const from = s < 0 ? min.getComponent(i) : s > 0 ? max.getComponent(i) : (min.getComponent(i) + max.getComponent(i)) / 2;
    return to[i] - from;
  });
  return g.translate(d[0], d[1], d[2]);
}

function shiftUVs(g: Geo): void {
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new THREE.Vector3()).multiplyScalar(1000).round();
  const uv = g.getAttribute('uv');
  const du = lattice(c.x, c.y, c.z) * 4, dv = lattice(c.z, c.x, c.y) * 4;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv);
}

/** Collects parts and merges them into one mesh per material. */
export class Parts {
  private list = new Map<THREE.Material, { emitter: boolean; geos: Geo[] }>();

  add(material: THREE.Material, ...geos: Geo[]): void {
    this.bucket(material, false).push(...geos);
  }
  /** Box by centre. */
  box(material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, r?: number): void {
    this.add(material, box(w, h, d, r).translate(x, y, z));
  }
  /** `place` rotates/translates; `at` then anchors the body (see `anchor`), carrying the piping with it. */
  soft(material: THREE.Material, s: Soft, place: (g: Geo) => void, at?: { side: [number | null, number | null, number | null]; to: V3 }): void {
    const all = [s.geometry, ...s.piping];
    all.forEach(place);
    if (at) {
      s.geometry.computeBoundingBox();
      const before = s.geometry.boundingBox!.min.clone();
      anchor(s.geometry, at.side, at.to);
      s.geometry.computeBoundingBox();
      const d = s.geometry.boundingBox!.min.clone().sub(before);
      s.piping.forEach((g) => g.translate(d.x, d.y, d.z));
    }
    this.add(material, ...all);
  }
  glow(material: THREE.Material, ...geos: Geo[]): void {
    this.bucket(material, true).push(...geos);
  }
  private bucket(material: THREE.Material, emitter: boolean): Geo[] {
    let b = this.list.get(material);
    if (!b) this.list.set(material, (b = { emitter, geos: [] }));
    return b.geos;
  }
  build(): THREE.Group {
    const group = new THREE.Group();
    for (const [material, { emitter, geos }] of this.list) {
      // every part takes its own piece of the texture, so boards and cushions never repeat
      if (!material.userData.unitUV) geos.forEach(shiftUVs);
      const mesh = new THREE.Mesh(clean(mergeGeometries(geos)!), material);
      mesh.castShadow = !emitter;
      mesh.receiveShadow = !emitter;
      if (emitter) mesh.userData.emitter = true;
      group.add(mesh);
    }
    return group;
  }
}
