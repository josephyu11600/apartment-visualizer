/**
 * Pure procedural PBR map generators (no DOM, no three). Deterministic.
 *
 * Arrays are RGBA8, row 0 = v 0 (DataTexture order, flipY false). Every pattern
 * is periodic over `tile` metres. Normals are OpenGL style (+Y = +v).
 */

export type PatternKind =
  | 'oak' | 'light-oak' | 'walnut' | 'herringbone-oak' | 'concrete' | 'tile-white' | 'tile-grey' | 'tile-hex'
  | 'marble' | 'carpet' | 'brick' | 'paint' | 'fabric' | 'leather' | 'steel' | 'brass'
  | 'wood-oak' | 'wood-walnut' | 'wood-white' | 'wood-black' | 'rug';

export interface PbrMaps {
  size: number;
  /** real-world size of one repeat, metres [u, v] */
  tile: [number, number];
  /** sRGB; null when the colour comes from the material alone */
  albedo: Uint8Array | null;
  normal: Uint8Array;
  /** roughness in G (R = occlusion 1) */
  orm: Uint8Array;
}

// ---------------------------------------------------------------- noise

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(a: number, b: number, c = 0): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return (h ^ (h >>> 16)) >>> 0;
}

const N = 512;
const MASK = N - 1;

/** tileable value noise table; `cells` lattice cells per period, 0..1 */
function noiseTable(cells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(N * N);
  const rand = mulberry32(seed);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const c = cells << o;
    const lattice = Float32Array.from({ length: c * c }, () => rand());
    for (let y = 0; y < N; y++) {
      const fy = (y * c) / N;
      const iy = fy | 0;
      const ty = (fy - iy) * (fy - iy) * (3 - 2 * (fy - iy));
      const r0 = iy * c;
      const r1 = ((iy + 1) % c) * c;
      for (let x = 0; x < N; x++) {
        const fx = (x * c) / N;
        const ix = fx | 0;
        const tx = (fx - ix) * (fx - ix) * (3 - 2 * (fx - ix));
        const ix1 = (ix + 1) % c;
        const a = lattice[r0 + ix] + (lattice[r0 + ix1] - lattice[r0 + ix]) * tx;
        const b = lattice[r1 + ix] + (lattice[r1 + ix1] - lattice[r1 + ix]) * tx;
        out[y * N + x] += (a + (b - a) * ty) * amp;
      }
    }
    total += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

let tables: { soft: Float32Array; cloud: Float32Array; fine: Float32Array } | null = null;
function noise() {
  tables ??= { soft: noiseTable(8, 2, 7), cloud: noiseTable(8, 5, 11), fine: noiseTable(128, 2, 23) };
  return tables;
}

/** bilinear, wrapping; x/y in table periods */
function tex(t: Float32Array, x: number, y: number): number {
  const fx = x * N;
  const fy = y * N;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const dx = fx - ix;
  const x0 = ix & MASK;
  const x1 = (ix + 1) & MASK;
  const r0 = (iy & MASK) * N;
  const r1 = ((iy + 1) & MASK) * N;
  const a = t[r0 + x0] + (t[r0 + x1] - t[r0 + x0]) * dx;
  const b = t[r1 + x0] + (t[r1 + x1] - t[r1 + x0]) * dx;
  return a + (b - a) * (fy - iy);
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
function smooth(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}
const mod = (v: number, m: number) => {
  const r = v % m;
  return r < 0 ? r + m : r;
};

// ---------------------------------------------------------------- framework

/** per-pixel result: r,g,b in sRGB 0..255, height in metres, roughness 0..1 */
type Px = Float64Array;
type Shade = (x: number, y: number, out: Px) => void;
interface Pattern {
  tile: [number, number];
  shade: Shade;
  colour: boolean;
}

function set(o: Px, r: number, g: number, b: number, h: number, rough: number) {
  o[0] = r;
  o[1] = g;
  o[2] = b;
  o[3] = h;
  o[4] = rough;
}

// ---------------------------------------------------------------- wood

interface Board {
  len: number;
  pith: number;
  depth: number;
  slope: number;
  spacing: number;
  tone: number;
  hue: number;
  ox: number;
  oy: number;
  kx: number;
  ky: number;
  kr: number;
}

function board(seed: number, len: number, width: number, knots: number, variation: number): Board {
  const r = mulberry32(seed);
  const hasKnot = r() < knots;
  return {
    len,
    pith: (r() - 0.5) * width * 1.6,
    depth: 0.015 + r() * 0.06,
    slope: (r() - 0.5) * 0.11,
    spacing: 0.006 + r() * 0.006,
    tone: 1 + (r() - 0.5) * variation,
    hue: (r() - 0.5) * 0.045,
    ox: r(),
    oy: r(),
    kx: len * (0.1 + 0.8 * r()),
    ky: (r() - 0.5) * width * 0.6,
    kr: hasKnot ? 0.005 + r() * 0.007 : 0,
  };
}

/** out: [tone multiplier, height m, roughness] for a point x along / y across the grain */
function grain(b: Board, x: number, y: number, contrast: number, out: Float64Array) {
  const { soft, cloud, fine } = noise();
  let dy = y - b.pith + (tex(soft, x * 0.22 + b.ox, y * 0.9 + b.oy) - 0.5) * 0.06 + (tex(cloud, x * 0.5 + b.oy, y * 2 + b.ox) - 0.5) * 0.012;
  let knot = 0;
  if (b.kr > 0) {
    const kdx = (x - b.kx) * 0.55;
    const kdy = y - b.ky;
    const d = Math.sqrt(kdx * kdx + kdy * kdy) / b.kr;
    if (d < 5) {
      // grain flows around the knot
      dy += (kdy >= 0 ? 1 : -1) * b.kr * 1.6 * Math.exp(-d * d * 0.2);
      knot = smooth(1.6, 0.4, d + (tex(fine, x * 2, y * 2) - 0.5) * 0.8);
    }
  }
  const h = b.depth + b.slope * (x - b.len * 0.5) + (tex(soft, x * 0.16 + b.oy, b.ox) - 0.5) * 0.15;
  const phase = Math.sqrt(dy * dy + h * h) / b.spacing + tex(cloud, x * 0.9 + b.oy, y * 3 + b.ox) * 1.6;
  const f = phase - Math.floor(phase);
  const late = smooth(0.35, 0.82, f) * (1 - smooth(0.86, 1, f));
  const strength = 0.35 + 1.3 * tex(cloud, x * 0.5 + b.ox, y * 2.5 + b.oy);
  const fibre = tex(fine, x * 0.55 + b.ox, y * 4.3 + b.oy) - 0.5;
  const streak = tex(cloud, x * 0.12 + b.oy, y * 2.2 + b.ox) - 0.5;
  const pore = smooth(0.66, 0.82, tex(fine, x * 1.7 + b.oy, y * 6.1 + b.ox)) * (0.35 + 0.65 * late);
  out[0] = b.tone * (1.04 - contrast * (late * strength * 0.13 + pore * 0.11 - fibre * 0.13 - streak * 0.2)) * (1 - knot * 0.42);
  out[1] = -late * 0.000025 - pore * 0.00007 + fibre * 0.00002;
  out[2] = 0.41 + (tex(cloud, x * 0.8 + b.ox, y * 0.8 + b.oy) - 0.5) * 0.2 + late * 0.03 + pore * 0.11 + knot * 0.05;
}

type Rgb = [number, number, number];

function woodPixel(o: Px, base: Rgb, b: Board, g: Float64Array, edge: number, bevel: number) {
  const e = smooth(0, bevel, edge);
  const shade = g[0] * (0.66 + 0.34 * e);
  set(o, base[0] * shade * (1 + b.hue), base[1] * shade, base[2] * shade * (1 - b.hue * 1.6), g[1] - (1 - e) * 0.0007, g[2] + (1 - e) * 0.15);
}

function planks(base: Rgb, seed: number, px: number, variation: number, contrast: number): Pattern {
  const W = 3.6;
  const H = 2.4;
  const rows = 15;
  const width = H / rows;
  const rand = mulberry32(seed);
  const layout = Array.from({ length: rows }, (_, i) => {
    const a = 1.2 + rand() * 1.2;
    const start = mod(i * 1.37 + rand() * 0.5, W);
    return { start, a, boards: [board(hash(seed, i, 1), a, width, 0.3, variation), board(hash(seed, i, 2), W - a, width, 0.3, variation)] };
  });
  const bevel = Math.max(0.0016, (H / px) * 1.4);
  const g = new Float64Array(3);
  return {
    tile: [W, H],
    colour: true,
    shade(x, y, o) {
      const i = Math.min(rows - 1, Math.floor(y / width));
      const row = layout[i];
      let lx = mod(x - row.start, W);
      let b = row.boards[0];
      if (lx >= row.a) {
        lx -= row.a;
        b = row.boards[1];
      }
      const ly = y - (i + 0.5) * width;
      grain(b, lx, ly, contrast, g);
      woodPixel(o, base, b, g, Math.min(lx, b.len - lx, width * 0.5 - Math.abs(ly)), bevel);
    },
  };
}

/** classic 90° herringbone, zigzag columns running along u */
function herringbone(base: Rgb, px: number): Pattern {
  const w = 0.09;
  const n = 6;
  const tile: [number, number] = [8 * Math.SQRT2 * w, 2 * n * Math.SQRT2 * w];
  const boards = Array.from({ length: 16 * 24 * 2 }, (_, i) => board(hash(5, i), n * w, w, 0.12, 0.2));
  const bevel = Math.max(0.0014, (tile[1] / px) * 1.4);
  const k = 1 / (Math.SQRT2 * w);
  const g = new Float64Array(3);
  return {
    tile,
    colour: true,
    shade(x, y, o) {
      // cell coordinates: the lattice is turned 45°
      const cx = (x + y) * k + 0.25;
      const cy = (x - y) * k;
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      const t = mod(ix - iy, 2 * n);
      let x0 = ix;
      let y0 = iy;
      let along: number;
      let across: number;
      let vertical = 0;
      if (t < n) {
        x0 = ix - t;
        along = (cx - x0) * w;
        across = (cy - iy - 0.5) * w;
      } else {
        vertical = 1;
        y0 = iy - (2 * n - 1 - t);
        along = (cy - y0) * w;
        across = (cx - ix - 0.5) * w;
      }
      const b = boards[(mod(x0 + y0, 16) * 24 + mod(x0 - y0, 24)) * 2 + vertical];
      grain(b, along, across, 0.9, g);
      woodPixel(o, base, b, g, Math.min(along, n * w - along, w * 0.5 - Math.abs(across)), bevel);
    },
  };
}

/** unjointed veneer/solid timber, grain along u */
function solidWood(base: Rgb, contrast: number, rough: number, seed: number): Pattern {
  const W = 1.8;
  const H = 1.2;
  const staves = 10;
  const width = H / staves;
  const boards = Array.from({ length: staves }, (_, i) => board(hash(seed, i), W, width, 0.12, 0.07));
  const offsets = boards.map((_, i) => (hash(seed, i, 9) % 1000) / 1000 * W);
  const g = new Float64Array(3);
  return {
    tile: [W, H],
    colour: true,
    shade(x, y, o) {
      const i = Math.min(staves - 1, Math.floor(y / width));
      const b = boards[i];
      const lx = mod(x - offsets[i], W);
      const ly = y - (i + 0.5) * width;
      grain(b, lx, ly, contrast, g);
      // the grain restarts once per repeat: blend it into the previous period
      const fade = 0.15;
      if (lx < fade) {
        const tone = g[0];
        const height = g[1];
        const r = g[2];
        grain(b, lx + W, ly, contrast, g);
        const t = smooth(0, fade, lx);
        g[0] = g[0] + (tone - g[0]) * t;
        g[1] = g[1] + (height - g[1]) * t;
        g[2] = g[2] + (r - g[2]) * t;
      }
      set(o, base[0] * g[0], base[1] * g[0], base[2] * g[0], g[1], g[2] + rough);
    },
  };
}

// ---------------------------------------------------------------- tile & stone

function tiles(base: Rgb, grout: Rgb, px: number): Pattern {
  const S = 1.2;
  const half = Math.max(0.00125, (S / px) * 0.8);
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const row = Math.floor(y / 0.3) & 3;
      const sx = x + (row & 1) * 0.3;
      const col = mod(Math.floor(sx / 0.6), 2);
      const lx = mod(sx, 0.6);
      const ly = mod(y, 0.3);
      const edge = Math.min(lx, 0.6 - lx, ly, 0.3 - ly) - half;
      if (edge <= 0) {
        const s = 0.9 + 0.2 * tex(fine, x * 2.5, y * 2.5);
        set(o, grout[0] * s, grout[1] * s, grout[2] * s, -0.0012 + 0.0002 * s, 0.85);
        return;
      }
      const id = hash(row, col, 3);
      const e = smooth(0, 0.003, edge);
      const u = x / S;
      const v = y / S;
      const s = 1 + ((id % 100) / 100 - 0.5) * 0.035 + (tex(cloud, u * 3 + (id % 7) / 7, v * 3) - 0.5) * 0.05;
      // glaze waviness plus a slightly cushioned edge
      const h = (tex(cloud, u * 1.5 + (id % 13) / 13, v * 1.5) - 0.5) * 0.0006 - (1 - e) * (1 - e) * 0.001;
      set(o, base[0] * s, base[1] * s, base[2] * s, h, 0.14 + 0.08 * tex(cloud, u * 2, v * 2 + 0.3));
    },
  };
}

function hexMosaic(px: number): Pattern {
  const d = 0.05; // flat to flat
  const rowH = d * Math.sqrt(3);
  const tile: [number, number] = [12 * d, 7 * rowH];
  const half = Math.max(0.0012, (tile[0] / px) * 0.8);
  const s3 = Math.sqrt(3) / 2;
  return {
    tile,
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const ax = Math.floor(x / d);
      const ay = Math.floor(y / rowH);
      const adx = x - (ax + 0.5) * d;
      const ady = y - (ay + 0.5) * rowH;
      const bx = Math.round(x / d);
      const by = Math.round(y / rowH);
      const bdx = x - bx * d;
      const bdy = y - by * rowH;
      const useA = adx * adx + ady * ady < bdx * bdx + bdy * bdy;
      const dx = Math.abs(useA ? adx : bdx);
      const dy = Math.abs(useA ? ady : bdy);
      const edge = d * 0.5 - Math.max(dx, dx * 0.5 + dy * s3) - half;
      if (edge <= 0) {
        const s = 0.9 + 0.2 * tex(fine, x * 5, y * 5);
        set(o, 176 * s, 173 * s, 167 * s, -0.001 + 0.0001 * s, 0.85);
        return;
      }
      const id = useA ? hash(mod(ax, 12), mod(ay, 7), 1) : hash(mod(bx, 12), mod(by, 7), 2);
      const e = smooth(0, 0.0025, edge);
      const s = 1 + ((id % 100) / 100 - 0.5) * 0.06 + (tex(cloud, x * 8, y * 8) - 0.5) * 0.03;
      const tilt = (((id >>> 8) % 100) / 100 - 0.5) * (useA ? adx : bdx) * 0.012;
      set(o, 230 * s, 229 * s, 224 * s, -(1 - e) * (1 - e) * 0.0009 + tilt, 0.16 + ((id >>> 4) % 10) * 0.006);
    },
  };
}

function marble(): Pattern {
  const S = 2.4;
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { soft, cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const wu = (tex(soft, u, v) - 0.5) * 0.35 + (tex(cloud, u * 2, v * 2) - 0.5) * 0.07;
      const wv = (tex(soft, u + 0.37, v + 0.61) - 0.5) * 0.35 + (tex(cloud, u * 2 + 0.5, v * 2) - 0.5) * 0.07;
      const pu = u + wu;
      const pv = v + wv;
      // veins are iso-lines of noise squeezed across one diagonal (integer maps keep it periodic)
      const a = Math.abs(tex(soft, (pu - pv) * 0.5 * 2 + 0.13, (pu + pv) * 0.25 * 4 + 0.71) - 0.5);
      const b = Math.abs(tex(soft, (pu - pv) + 0.52, (pu + pv) * 2 + 0.29) - 0.5);
      const mask = smooth(0.38, 0.66, tex(soft, u + 0.7, v + 0.2));
      const main = Math.exp(-a * 130) * (0.1 + 0.75 * mask) + Math.exp(-a * 17) * 0.34 * mask;
      const minor = Math.exp(-b * 110) * smooth(0.45, 0.7, tex(soft, u * 2, v * 2 + 0.5)) * 0.3;
      const cloudy = (tex(cloud, pu, pv) - 0.5) * 24 + (tex(fine, u * 3, v * 3) - 0.5) * 5;
      const vein = clamp01((main + minor) * (0.6 + 0.8 * tex(cloud, u * 3, v * 3)));
      set(o, 232 + cloudy - vein * 100, 230 + cloudy - vein * 98, 226 + cloudy - vein * 91, 0, 0.11 + vein * 0.05 + 0.04 * tex(cloud, u * 3, v * 3));
    },
  };
}

function concrete(): Pattern {
  const S = 2.4;
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const wu = (tex(cloud, u * 2, v * 2) - 0.5) * 0.3;
      const big = tex(cloud, u + wu, v + wu) - 0.5;
      const mid = tex(cloud, u * 4 + wu, v * 4) - 0.5;
      const sand = tex(fine, u * 6, v * 6) - 0.5;
      const pin = smooth(0.77, 0.86, tex(fine, u * 2 + 0.4, v * 2 + 0.1));
      const s = 1 + big * 0.3 + mid * 0.14 + sand * 0.09 - pin * 0.3;
      set(o, 158 * s, 155 * s, 149 * s, sand * 0.00012 + mid * 0.0002 - pin * 0.0008, 0.55 - big * 0.3 + pin * 0.3);
    },
  };
}

function brick(px: number): Pattern {
  const S = 0.9;
  const bw = 0.225;
  const bh = 0.075;
  const half = Math.max(0.005, (S / px) * 0.8);
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const rag = (tex(cloud, u * 7, v * 7) - 0.5) * 0.006;
      const row = mod(Math.floor(y / bh), 12);
      const sx = x + (row & 1) * bw * 0.5;
      const col = mod(Math.floor(sx / bw), 4);
      const lx = mod(sx, bw);
      const ly = mod(y, bh);
      const edge = Math.min(lx, bw - lx, ly, bh - ly) - half + rag;
      const grit = tex(fine, u * 3, v * 3) - 0.5;
      if (edge <= 0) {
        const s = 1 + grit * 0.3;
        set(o, 184 * s, 176 * s, 163 * s, -0.004 + grit * 0.0012, 0.95);
        return;
      }
      const id = hash(row, col, 7);
      const t = (id % 100) / 100;
      const blot = tex(cloud, u * 5 + (id % 11) / 11, v * 5) - 0.5;
      const s = 0.85 + t * 0.3 + blot * 0.45 + grit * 0.2;
      const hue = (((id >>> 8) % 100) / 100 - 0.5) * 16;
      const e = smooth(0, 0.004, edge);
      set(o, (148 + hue) * s, (80 + hue * 0.4) * s, 61 * s, -(1 - e) * 0.0022 + grit * 0.001 + blot * 0.002, 0.82 + grit * 0.15);
    },
  };
}

// ---------------------------------------------------------------- textiles, leather, metal, paint

function carpet(): Pattern {
  const S = 0.48;
  const loop = 0.005;
  const n = Math.round(S / loop);
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const wx = x + (tex(fine, u, v) - 0.5) * 0.003;
      const wy = y + (tex(fine, u + 0.5, v) - 0.5) * 0.003;
      const row = Math.floor(wy / loop);
      const sx = wx / loop + (row & 1) * 0.5;
      const col = Math.floor(sx);
      const id = hash(mod(row, n), mod(col, n), 5);
      const dx = (sx - col - 0.5) * 2;
      const dy = (wy / loop - row - 0.5) * 2;
      const dome = Math.max(0, 1 - dx * dx * 0.8 - dy * dy);
      const twist = tex(fine, u * 2, v * 2) - 0.5;
      const s = (0.76 + 0.3 * dome + ((id % 100) / 100 - 0.5) * 0.2 + twist * 0.15) * (1 + (tex(cloud, u, v) - 0.5) * 0.1);
      set(o, 178 * s, 170 * s, 158 * s, Math.sqrt(dome) * 0.0022 + twist * 0.0005, 0.95);
    },
  };
}

/** plain weave; `thread` pitch in metres */
function weave(S: number, thread: number, slub: number, depth: number): Pattern {
  const n = Math.round(S / thread / 2) * 2;
  const p = S / n;
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { soft, cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const tx = x / p + (tex(fine, u, v) - 0.5) * 0.6;
      const ty = y / p + (tex(fine, u + 0.3, v + 0.7) - 0.5) * 0.6;
      const i = Math.floor(tx);
      const j = Math.floor(ty);
      const warpUp = ((i + j) & 1) === 0;
      const across = Math.sin((warpUp ? tx - i : ty - j) * Math.PI);
      const along = Math.sin((warpUp ? ty - j : tx - i) * Math.PI);
      const h = across * (0.55 + 0.45 * along);
      const yarn = (hash(warpUp ? mod(i, n) : mod(j, n), warpUp ? 1 : 2) % 100) / 100 - 0.5;
      // broad, soft unevenness of dye and nap: this, not the threads, is what reads from across a room
      const broad = (tex(soft, u + 0.15, v + 0.4) - 0.5) * 0.05 + (tex(cloud, u * 2, v * 2) - 0.5) * 0.04;
      const s = 0.94 + 0.08 * h + yarn * slub + broad;
      set(o, 190 * s, 186 * s, 178 * s, h * depth + yarn * depth * 0.4 + broad * 0.0006, 0.9);
    },
  };
}

function leather(): Pattern {
  const S = 0.3;
  const n = 100; // pebbles per repeat, 3 mm
  const pts = new Float32Array(n * n * 2);
  const rand = mulberry32(31);
  for (let i = 0; i < pts.length; i++) pts[i] = 0.1 + 0.8 * rand();
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const gx = u * n + (tex(fine, u, v) - 0.5) * 0.7;
      const gy = v * n + (tex(fine, u + 0.5, v + 0.5) - 0.5) * 0.7;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      let d1 = 9;
      let d2 = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const k = (mod(cy + j, n) * n + mod(cx + i, n)) * 2;
          const dx = cx + i + pts[k] - gx;
          const dy = cy + j + pts[k + 1] - gy;
          const d = dx * dx + dy * dy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      }
      const crease = smooth(0, 0.45, Math.sqrt(d2) - Math.sqrt(d1));
      const pore = tex(fine, u * 2, v * 2) - 0.5;
      const s = 0.9 + 0.1 * crease + (tex(cloud, u, v) - 0.5) * 0.18 + pore * 0.05;
      set(o, 150 * s, 120 * s, 95 * s, crease * 0.00025 + pore * 0.00006, 0.5 - 0.1 * crease + pore * 0.08);
    },
  };
}

function rug(): Pattern {
  const S = 0.8;
  return {
    tile: [S, S],
    colour: true,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const u = x / S;
      const v = y / S;
      const tuft = tex(fine, u * 1.5, v * 1.5) - 0.5;
      const fibre = tex(fine, u * 4 + 0.2, v * 4) - 0.5;
      const lay = tex(cloud, u + 0.2, v) - 0.5;
      const knot = tex(fine, u * 3 + 0.5, v * 1.2) - 0.5;
      const s = 0.98 + tuft * 0.26 + fibre * 0.16 + lay * 0.2 + knot * 0.12;
      set(o, 190 * s, 183 * s, 170 * s, tuft * 0.0028 + fibre * 0.0008 + knot * 0.001, 0.97);
    },
  };
}

function brushed(base: Rgb, rough: number): Pattern {
  const S = 0.5;
  const rows = 400; // 1.25 mm, coarse enough not to sparkle once mipmapped
  return {
    tile: [S, S],
    colour: false,
    shade(x, y, o) {
      const { cloud } = noise();
      const u = x / S;
      const v = y / S;
      // unbroken streaks along u, fading in and out a little along their length
      const t = v * rows;
      const i = Math.floor(t);
      const at = (k: number) => (hash(mod(k, rows), 17) % 1000) / 1000 - 0.5;
      const line = (at(i) + (at(i + 1) - at(i)) * (t - i)) * (0.7 + 0.6 * tex(cloud, u, v * 8));
      set(o, base[0], base[1], base[2], line * 0.000006, rough + line * 0.045);
    },
  };
}

function paint(): Pattern {
  const S = 1;
  return {
    tile: [S, S],
    colour: false,
    shade(x, y, o) {
      const { cloud, fine } = noise();
      const stipple = tex(fine, x, y) - 0.5;
      const wave = tex(cloud, x, y) - 0.5;
      set(o, 0, 0, 0, stipple * 0.00022 + wave * 0.0008, 0.85 + stipple * 0.06 + wave * 0.04);
    },
  };
}

function pattern(kind: PatternKind, px: number): Pattern {
  switch (kind) {
    case 'oak': return planks([176, 138, 94], 101, px, 0.17, 0.95);
    case 'light-oak': return planks([203, 176, 138], 202, px, 0.11, 0.75);
    case 'walnut': return planks([107, 74, 50], 303, px, 0.2, 1.05);
    case 'herringbone-oak': return herringbone([176, 138, 94], px);
    case 'wood-oak': return solidWood([176, 138, 94], 0.85, 0.02, 41);
    case 'wood-walnut': return solidWood([107, 74, 50], 1, 0, 42);
    case 'wood-white': return solidWood([232, 230, 224], 0.12, -0.03, 43);
    case 'wood-black': return solidWood([42, 38, 35], 0.8, 0.03, 44);
    case 'tile-white': return tiles([231, 230, 226], [172, 169, 163], px);
    case 'tile-grey': return tiles([148, 148, 146], [104, 102, 98], px);
    case 'tile-hex': return hexMosaic(px);
    case 'marble': return marble();
    case 'concrete': return concrete();
    case 'brick': return brick(px);
    case 'carpet': return carpet();
    case 'fabric': return weave(0.3072, 0.0012, 0.07, 0.00012);
    case 'leather': return leather();
    case 'rug': return rug();
    case 'steel': return brushed([196, 196, 194], 0.3);
    case 'brass': return brushed([225, 193, 128], 0.25);
    case 'paint': return paint();
  }
}

export function tileSize(kind: PatternKind): [number, number] {
  return pattern(kind, 1024).tile;
}

export function generateMaps(kind: PatternKind, size: number): PbrMaps {
  const { tile, shade, colour } = pattern(kind, size);
  const count = size * size;
  const albedo = colour ? new Uint8ClampedArray(count * 4) : null;
  const orm = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);
  const o = new Float64Array(5);
  const du = tile[0] / size;
  const dv = tile[1] / size;
  for (let j = 0, i4 = 0, i = 0; j < size; j++) {
    const y = (j + 0.5) * dv;
    for (let k = 0; k < size; k++, i++, i4 += 4) {
      shade((k + 0.5) * du, y, o);
      if (albedo) {
        albedo[i4] = o[0];
        albedo[i4 + 1] = o[1];
        albedo[i4 + 2] = o[2];
        albedo[i4 + 3] = 255;
      }
      height[i] = o[3];
      orm[i4] = 255;
      orm[i4 + 1] = o[4] * 255;
      orm[i4 + 2] = 255;
      orm[i4 + 3] = 255;
    }
  }
  return {
    size,
    tile,
    albedo: albedo && new Uint8Array(albedo.buffer),
    normal: normalsFromHeight(height, size, du, dv),
    orm: new Uint8Array(orm.buffer),
  };
}

/** wrapping central differences; du/dv are metres per texel */
export function normalsFromHeight(height: Float32Array, size: number, du: number, dv: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let j = 0, p = 0; j < size; j++) {
    const row = j * size;
    const up = ((j + 1) % size) * size;
    const down = ((j + size - 1) % size) * size;
    for (let i = 0; i < size; i++, p += 4) {
      const nx = -(height[row + (i === size - 1 ? 0 : i + 1)] - height[row + (i === 0 ? size - 1 : i - 1)]) / (2 * du);
      const ny = -(height[up + i] - height[down + i]) / (2 * dv);
      const s = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      out[p] = 128 + nx * s;
      out[p + 1] = 128 + ny * s;
      out[p + 2] = 127.5 + s;
      out[p + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------- tinting

export function srgbToLinear(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/**
 * Neutralise an albedo map (keep only its luminance variation) and multiply it
 * by `target` (linear RGB), so the linear average is the requested colour.
 */
export function tintAlbedo(albedo: Uint8Array, target: [number, number, number]): Uint8Array {
  const lin = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i));
  const count = albedo.length / 4;
  const lum = new Uint8Array(count);
  let mean = 0;
  for (let i = 0; i < count; i++) {
    const l = 0.2126 * lin[albedo[i * 4]] + 0.7152 * lin[albedo[i * 4 + 1]] + 0.0722 * lin[albedo[i * 4 + 2]];
    mean += l;
    lum[i] = linearToSrgb(l) * 255 + 0.5;
  }
  mean /= count;
  let peak = 0;
  for (let i = 0; i < count; i += 97) peak = Math.max(peak, lin[lum[i]] / mean);
  // bright targets have no headroom: flatten the variation instead of clipping
  const top = Math.max(...target);
  const k = peak > 1 ? Math.max(0.2, Math.min(1, (1 / Math.max(top, 1e-4) - 1) / (peak - 1))) : 1;
  const lut = new Uint8Array(256 * 3);
  for (let l = 0; l < 256; l++) {
    const ratio = Math.max(0, 1 + (lin[l] / mean - 1) * k);
    for (let c = 0; c < 3; c++) lut[l * 3 + c] = linearToSrgb(Math.min(1, target[c] * ratio)) * 255 + 0.5;
  }
  const out = new Uint8Array(albedo.length);
  for (let i = 0; i < count; i++) {
    const l = lum[i] * 3;
    out[i * 4] = lut[l];
    out[i * 4 + 1] = lut[l + 1];
    out[i * 4 + 2] = lut[l + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}
