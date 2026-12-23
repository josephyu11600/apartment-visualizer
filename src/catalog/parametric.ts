/** Built-in furniture. Everything is rebuilt at the requested size: boards and legs keep their real thickness. */
import * as THREE from 'three';
import { getLibrary } from '../materials/library';
import { anchor, box, disc, lathe, leg, metreUVs, noise, Parts, pillow, rng, sheet, soft, spline, taper, tube, type V3 } from './geometry';
import { kelvinToRGB } from './kelvin';
import type { BuildOptions, Category, Dims, LightSpec, Mount, ParametricAsset } from './types';

// ---------------------------------------------------------------- materials

const lib = () => getLibrary();
type Mat = THREE.MeshPhysicalMaterial;
const derived = new Map<string, Mat>();
/** Cached clone: library materials are shared and must not be mutated. */
function variant(base: Mat, key: string, change: (m: Mat) => void): Mat {
  const id = `${base.uuid}:${key}`;
  let m = derived.get(id);
  if (!m) {
    m = base.clone();
    change(m);
    derived.set(id, m);
  }
  return m;
}
const paint = (c: string) => lib().surface('paint', c);
const ceramic = (c: string) => lib().surface('ceramic', c);
const doubleSided = (m: Mat) => variant(m, 'double', (x) => (x.side = THREE.DoubleSide));
/** `level`: emissiveIntensity in scene units (shade ≈ 3, bare bulb ≈ 20). */
function glow(base: Mat, o: BuildOptions, level: number): Mat {
  if (!o.lit) return base;
  const t = o.temperature ?? 2700;
  return variant(base, `glow${t}:${level}`, (m) => {
    m.emissive = new THREE.Color().setRGB(...kelvinToRGB(t));
    m.emissiveMap = base.map; // cloth glows through its own weave and colour
    m.emissiveIntensity = level;
  });
}
const bulb = (o: BuildOptions) => glow(doubleSided(ceramic('#f4efe6')), o, 20);
const shadeFabric = (o: BuildOptions) => glow(doubleSided(lib().fabric(o.color ?? '#eee6d6')), o, 2);

// ---------------------------------------------------------------- shared parts

const PI = Math.PI;
const WOOD_LEG = () => lib().woodSolid('walnut');

function sofa(p: Parts, [W, H, D]: Dims, color: string, seats: number, chaise: boolean) {
  const fab = lib().fabric(color);
  const wood = WOOD_LEG();
  const legH = 0.12, baseTop = 0.3, seatTop = 0.46;
  const arm = Math.min(0.17, W * 0.12), armTop = Math.min(0.63, H * 0.76);
  const depth = chaise ? Math.min(0.95, D * 0.65) : D; // depth of the main run
  const back = -D / 2, mainFront = back + depth;
  const inner = W - 2 * arm, cw = inner / seats;
  const rand = rng(seats * 7 + 3);
  const slab = (w: number, h: number, d: number, r: number, crown: number, pipe: number, x: number, y: number, z: number, puff = 0, wrinkle = 0) =>
    p.soft(fab, soft(w, h, d, r, crown, pipe, 12, { puff, wrinkle, seed: 1 + rand() * 9 }), (g) => g.translate(x, y + h / 2, z + d / 2));

  slab(W - 0.01, baseTop - legH, depth - 0.005, 0.03, 0, 0.003, 0, legH, back);
  for (const s of [-1, 1]) slab(arm, armTop - legH, depth, 0.065, 0.016, 0.0035, s * (W / 2 - arm / 2), legH, back, 0.006, 0.0015);
  slab(inner, H * 0.74 - baseTop, 0.14, 0.055, 0.01, 0, 0, baseTop - 0.005, back);
  const chaiseX = inner / 2 - cw / 2;
  if (chaise) {
    const len = D - depth;
    // reaches the outer side of the right arm
    slab(cw + arm, baseTop - legH, len + 0.02, 0.03, 0, 0.003, W / 2 - (cw + arm) / 2, legH, mainFront - 0.02);
  }
  for (let i = 0; i < seats; i++) {
    const x = -inner / 2 + cw * (i + 0.5);
    const isChaise = chaise && i === seats - 1;
    const front = isChaise ? D / 2 : mainFront;
    const z0 = back + 0.13;
    slab(cw - 0.006, seatTop - baseTop + 0.005, front - z0, 0.055, 0.034, 0.0035, x, baseTop - 0.005, z0, 0.008, 0.0035);
    const bh = H - seatTop + 0.02, bt = Math.min(0.21, depth * 0.23);
    // back cushion: built lying down (crown +y), stood up to face +z, then leaned back, never quite straight
    const lean = -0.11 - rand() * 0.05, tilt = (rand() - 0.5) * 0.035, sink = rand() * 0.014;
    p.soft(fab, soft(cw - 0.012, bt, bh, 0.085, 0.07, 0.0035, 12, { puff: 0.014, wrinkle: 0.007, seed: 2 + rand() * 9 }), (g) => {
      g.rotateX(PI / 2).rotateX(lean).rotateZ(tilt);
      g.translate(x, 0, back + 0.14 + bt / 2 + 0.01);
    }, { side: [null, 1, null], to: [0, H - (i === 0 ? 0 : sink), 0] });
  }
  const xs = [-W / 2 + 0.07, W / 2 - 0.07];
  for (const x of xs) for (const z of [back + 0.07, mainFront - 0.07]) p.add(wood, leg([x, 0, z], [x, legH + 0.01, z], 0.018, 0.03));
  if (chaise) for (const x of [chaiseX - cw / 2 + 0.07, W / 2 - 0.07]) p.add(wood, leg([x, 0, D / 2 - 0.07], [x, legH + 0.01, D / 2 - 0.07], 0.018, 0.03));
}

/** Round tapered legs, optionally splayed: feet at the corners of a w×d rectangle (outer extents). */
function fourLegs(p: Parts, m: THREE.Material, w: number, d: number, h: number, r = 0.022, splay = 0.03, z0 = 0) {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - r * 0.7), z = sz * (d / 2 - r * 0.7);
      p.add(m, leg([x, 0, z0 + z], [x - sx * splay, h, z0 + z - sz * splay], r * 0.7, r));
    }
  }
}

function table(p: Parts, [W, H, D]: Dims, wood: Mat, top: number, shelf: boolean) {
  p.box(wood, W, top, D, 0, H - top / 2, 0, 0.008);
  fourLegs(p, wood, W - 0.06, D - 0.06, H - top, shelf ? 0.024 : 0.032, 0.02);
  const aw = W - 0.16, ad = D - 0.16;
  for (const s of [-1, 1]) {
    p.box(wood, aw, 0.06, 0.02, 0, H - top - 0.03, s * ad / 2);
    p.box(wood, 0.02, 0.06, ad, s * aw / 2, H - top - 0.03, 0);
  }
  if (shelf) p.box(wood, W - 0.14, 0.018, D - 0.14, 0, H * 0.3, 0);
}

function chairBack(w: number, h: number, t: number, bend: number) {
  // thin padded/bent board facing +z, ends curving forward; total depth t + bend
  const s = soft(w, t, h, Math.min(t * 0.48, 0.025), 0, 0, 20).geometry;
  s.rotateX(PI / 2);
  const pos = s.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + bend * ((2 * pos.getX(i)) / w) ** 2);
  s.computeVertexNormals();
  return metreUVs(s);
}

interface CabinetSpec {
  legs: number;
  /** Fronts, bottom row first: relative heights. */
  rows: number[];
  cols: number;
  handle: 'bar' | 'knob' | 'tall';
}

function cabinet(p: Parts, [W, H, D]: Dims, wood: Mat, metal: Mat, spec: CabinetSpec) {
  const t = 0.018, ft = 0.018, hd = 0.022; // board, front, handle projection
  const cd = D - ft - hd;
  const zc = -D / 2 + cd / 2, zf = -D / 2 + cd + ft / 2, zh = D / 2 - 0.006;
  const y0 = spec.legs, bodyH = H - y0;
  p.box(wood, W, 0.025, D - hd, 0, H - 0.0125, -hd / 2, 0.005);
  p.box(wood, W - 0.004, t, cd, 0, y0 + t / 2, zc);
  for (const s of [-1, 1]) p.box(wood, t, bodyH - 0.025, cd, s * (W / 2 - t / 2), y0 + (bodyH - 0.025) / 2, zc, 0.002);
  p.box(wood, W - 2 * t, bodyH - 0.025 - t, 0.008, 0, y0 + t + (bodyH - 0.025 - t) / 2, -D / 2 + 0.004, 0.001);
  // dark interior so the gaps read as shadow lines
  p.box(paint('#1b1917'), W - 2 * t, bodyH - 0.05, 0.004, 0, y0 + bodyH / 2 - 0.01, -D / 2 + cd - 0.012, 0.001);
  const total = spec.rows.reduce((a, b) => a + b, 0);
  const avail = bodyH - 0.028, fw = (W - 0.004) / spec.cols;
  let y = y0;
  for (const row of spec.rows) {
    const rh = (row / total) * avail;
    for (let c = 0; c < spec.cols; c++) {
      const x = -W / 2 + 0.002 + fw * (c + 0.5);
      p.box(wood, fw - 0.004, rh - 0.004, ft, x, y + rh / 2, zf, 0.003);
      if (spec.handle === 'knob') p.add(metal, disc(0.014, hd, 0.006, 24).rotateX(PI / 2).translate(x, y + rh / 2, D / 2 - hd));
      else {
        const tall = spec.handle === 'tall';
        const len = tall ? Math.min(0.35, rh * 0.3) : Math.min(0.14, fw * 0.4);
        const hx = tall ? x + (c < spec.cols / 2 ? 1 : -1) * (fw / 2 - 0.045) : x;
        const hy = tall ? y + rh * 0.52 : y + rh / 2 + Math.max(0, rh / 2 - 0.05);
        p.box(metal, tall ? 0.012 : len, tall ? len : 0.012, 0.012, hx, hy, zh, 0.005);
        for (const s of [-1, 1]) p.box(metal, 0.01, 0.01, hd - 0.01, hx + (tall ? 0 : s * len * 0.4), hy + (tall ? s * len * 0.4 : 0), D / 2 - 0.012 - (hd - 0.01) / 2, 0.002);
      }
    }
    y += rh;
  }
  if (y0 > 0) fourLegs(p, wood, W - 0.04, D - hd - 0.04, y0, 0.022, 0.015, -hd / 2);
}

const BOOKS = ['#7e453a', '#2c4152', '#cfc5b0', '#56665a', '#a98552', '#34322f', '#ddd6c6', '#6a5662', '#8d877c', '#b9ad98'];

function bookRow(p: Parts, rand: () => number, x0: number, x1: number, y: number, maxH: number, depth: number, front: number) {
  let x = x0;
  while (x < x1 - 0.06) {
    if (rand() < 0.08) { x += 0.05 + rand() * 0.09; continue; }
    const w = 0.018 + rand() * 0.028;
    const h = Math.min(maxH, maxH * (0.62 + rand() * 0.35));
    const d = depth * (0.7 + rand() * 0.25);
    const cover = paint(BOOKS[Math.floor(rand() * BOOKS.length)]);
    const z = front - d / 2 - rand() * 0.015;
    // the odd book leans on its neighbours
    const lean = rand() < 0.12 && x + w + h * 0.19 < x1 ? -0.17 : 0;
    const x2 = lean ? x + Math.sin(-lean) * h : x;
    const stand = (g: THREE.BufferGeometry, dy: number, dz = 0) => g.translate(w / 2, dy, 0).rotateZ(lean).translate(x2, y, z + dz);
    p.add(cover, stand(box(w, h, d, Math.min(0.005, w * 0.3), 1), h / 2));
    p.add(paint('#e6dcc3'), stand(box(w * 0.82, 0.002, d * 0.93, 0.0005, 1), h + 0.0002, -d * 0.02));
    // title bands on the spine
    const band = paint(rand() < 0.5 ? '#c9b684' : '#e4ded0');
    const at = 0.62 + rand() * 0.18;
    const strip = (bh: number) => metreUVs(new THREE.PlaneGeometry(w * 0.72, bh).toNonIndexed());
    p.add(band, stand(strip(h * (0.02 + rand() * 0.1)), h * at, d / 2 + 0.0004));
    if (rand() < 0.6) p.add(band, stand(strip(0.003), h * (0.1 + rand() * 0.1), d / 2 + 0.0004));
    x = x2;
    x += w + 0.001;
  }
}

function bookcase(p: Parts, [W, H, D]: Dims, wood: Mat) {
  const t = 0.022, plinth = 0.06;
  for (const s of [-1, 1]) p.box(wood, t, H, D, s * (W / 2 - t / 2), H / 2, 0, 0.002);
  p.box(wood, W - 2 * t, t, D, 0, H - t / 2, 0, 0.002);
  p.box(wood, W - 2 * t, plinth, 0.018, 0, plinth / 2, D / 2 - 0.03);
  p.box(wood, W - 2 * t, H - plinth, 0.006, 0, plinth + (H - plinth) / 2 - 0.001, -D / 2 + 0.003, 0.001);
  const n = Math.max(1, Math.round((H - plinth) / 0.33));
  const gap = (H - plinth - t) / n;
  const rand = rng(11);
  for (let i = 0; i < n; i++) {
    const y = plinth + i * gap;
    p.box(wood, W - 2 * t, t, D - 0.008, 0, y + t / 2, 0.002, 0.002);
    const fill = 0.45 + rand() * 0.5;
    const left = rand() < 0.5;
    const span = (W - 2 * t) * fill;
    const x0 = left ? -W / 2 + t : W / 2 - t - span;
    bookRow(p, rand, x0, x0 + span, y + t, gap - t - 0.015, D - 0.04, D / 2 - 0.012);
  }
}

function bed(p: Parts, [W, H, D]: Dims, o: BuildOptions) {
  const frame = lib().woodSolid('oak');
  // The chosen colour is the bedding; frame and sheets stay neutral.
  const head = lib().fabric(o.color ? '#b5ac9c' : '#8d8a82');
  const linen = lib().fabric(o.color ?? '#e9e6df');
  const sheetMat = lib().fabric('#ddd8ce');
  const throwMat = lib().fabric(o.color ? `#${new THREE.Color(o.color).multiplyScalar(0.55).getHexString()}` : '#9c7a62');
  const headT = 0.1, railTop = 0.3, mTop = 0.52;
  const back = -D / 2, z0 = back + headT, z1 = D / 2;
  p.soft(head, soft(W, headT, H - 0.12, 0.048, 0.022, 0.004, 16, { puff: 0.006 }), (g) => {
    g.rotateX(PI / 2);
  }, { side: [0, 1, -1], to: [0, H, back] });
  for (const s of [-1, 1]) {
    p.box(head, 0.06, H * 0.14, headT * 0.6, s * (W / 2 - 0.1), H * 0.07, back + headT / 2, 0.008);
    p.box(frame, 0.035, railTop - 0.12, z1 - z0, s * (W / 2 - 0.0175), 0.12 + (railTop - 0.12) / 2, (z0 + z1) / 2, 0.01);
    p.add(frame, leg([s * (W / 2 - 0.045), 0, z1 - 0.06], [s * (W / 2 - 0.045), 0.13, z1 - 0.06], 0.022, 0.032));
  }
  p.box(frame, W - 0.07, railTop - 0.12, 0.035, 0, 0.12 + (railTop - 0.12) / 2, z1 - 0.0175, 0.01);
  const mw = W - 0.09, ml = z1 - z0 - 0.05;
  p.soft(sheetMat, soft(mw, mTop - 0.24, ml, 0.06, 0.006, 0.004, 14), (g) => g.translate(0, (mTop + 0.24) / 2, z0 + ml / 2));

  // Everything on top follows one duvet surface, so the layers can never cut through each other.
  const R = 0.075, loft = 0.048, a = mw / 2 - R + 0.012, arc = (PI / 2) * R;
  const drop = mTop + loft - R - (railTop + 0.012);
  const reach = arc + drop;
  const zEnd = z0 + ml - R + 0.012;
  const zStart = z0 + Math.min(0.56, ml * 0.29);
  /** (s across, t along) in unrolled cloth coordinates, `lift` above the duvet. */
  const cover = (s: number, t: number, lift: number): V3 => {
    const ox = Math.max(0, Math.abs(s) - a), oz = Math.max(0, t - zEnd);
    const over = Math.hypot(ox, oz);
    const d = Math.min(over, reach);
    const nx = over > 0 ? (ox / over) * Math.sign(s) : 0, nz = over > 0 ? oz / over : 0;
    const angle = Math.min(d / R, PI / 2);
    const hang = Math.max(0, d - arc);
    const down = Math.min(1, d / arc);
    // soft lumps of filling on top, a few long creases, gentle folds where it hangs
    const along = Math.abs(nx) > Math.abs(nz) ? t : s;
    const wave = noise(along * 6.5, hang * 4, 2) * 0.8 + noise(along * 15, hang * 9, 5) * 0.2;
    const lumps = noise(s * 3.2, t * 2.6, 1) * 0.014 + noise(s * 7 + t * 4, t * 3 - s * 2, 4) * 0.007 + noise(s * 17, t * 19, 7) * 0.002;
    const settle = Math.min(1, Math.max(0, (t - zStart) / 0.12) + 0.3);
    const up = loft * settle + lumps * (1 - down);
    const fold = Math.min(1, hang / 0.08) * wave * 0.014;
    const out = R * Math.sin(angle) + fold;
    const x = over > 0 ? Math.sign(s) * Math.min(Math.abs(s), a) + nx * (out + lift * Math.sin(angle)) : s;
    const z = over > 0 ? Math.min(t, zEnd) + nz * (out + lift * Math.sin(angle)) : t;
    const y = mTop - R + up + R * Math.cos(angle) - hang * (0.94 + 0.06 * wave) + lift * Math.cos(angle);
    return [x, y, z];
  };
  const cloth = (material: Mat, nu: number, nv: number, span: number, from: number, to: number, lift: (u: number, v: number) => number) => {
    const at = (u: number, v: number) => cover((2 * u - 1) * span, from + (to - from) * v, lift(u, v));
    p.add(doubleSided(material), sheet(nu, nv, (i, j) => at(i / nu, j / nv)));
    // rolled hem around the whole edge
    const hem: V3[] = [];
    for (let i = 0; i < 48; i++) hem.push(at(i / 48, 0));
    for (let i = 0; i < 32; i++) hem.push(at(1, i / 32));
    for (let i = 0; i < 48; i++) hem.push(at(1 - i / 48, 1));
    for (let i = 0; i < 32; i++) hem.push(at(0, 1 - i / 32));
    p.add(material, tube(hem, 0.006, true, 200, 4));
  };
  cloth(linen, 72, 80, a + reach, zStart, zEnd + reach, () => 0);
  // turned-down fold at the top of the duvet
  cloth(linen, 72, 12, a + reach - 0.01, zStart - 0.012, zStart + 0.24, (_u, v) => 0.006 + 0.026 * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 6)));
  // throw across the foot, casually uneven
  const tz = z1 - ml * 0.36;
  cloth(throwMat, 72, 20, a + reach - 0.015, tz, tz + ml * 0.24, (u, v) => 0.014 + noise(u * 14, v * 3, 9) * 0.004 + noise(u * 4, v * 7, 3) * 0.003);

  const n = mw > 1.15 ? 2 : 1;
  const pw = Math.min(0.7, mw / n - 0.04);
  const rand = rng(17);
  // low headboards get flatter, lower pillows
  const k = Math.min(1, (H - mTop - 0.02) / 0.36);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * (mw / n);
    // one propped against the headboard, one slumped in front of it
    const tall = Math.min(0.46, H - mTop - 0.05);
    p.soft(linen, pillow(pw, 0.17, tall, 3 + i), (g) => g.rotateX(PI / 2 - 0.3).rotateZ((rand() - 0.5) * 0.04).translate(x, mTop + tall * 0.48, z0 + 0.1));
    p.soft(sheetMat, pillow(pw - 0.05, 0.15 * k, 0.42 * k, 7 + i), (g) => g.rotateX(0.55 * k).rotateY((rand() - 0.5) * 0.12).translate(x + (rand() - 0.5) * 0.04, mTop + 0.065 + 0.1 * k, z0 + 0.3));
  }
  p.soft(throwMat, pillow(Math.min(0.5, mw * 0.5), 0.14 * k, 0.3 * k, 13), (g) => g.rotateX(0.85 * k).rotateY(0.07).translate(n > 1 ? -0.04 : 0.02, mTop + 0.065 + 0.09 * k, z0 + 0.5));
}

// ---------------------------------------------------------------- lamps

function drumShade(p: Parts, o: BuildOptions, x: number, y0: number, z: number, rTop: number, rBottom: number, h: number) {
  const m = shadeFabric(o);
  p.glow(m, lathe([[rBottom, 0], [(rBottom + rTop) / 2, h / 2], [rTop, h]], 72).translate(x, y0, z));
  const trim = paint('#d8cdb8');
  for (const [r, y] of [[rBottom, y0 + 0.004], [rTop, y0 + h - 0.004]]) {
    p.add(trim, metreUVs(new THREE.TorusGeometry(r - 0.004, 0.004, 8, 96)).rotateX(PI / 2).translate(x, y, z));
  }
}
function globe(p: Parts, o: BuildOptions, x: number, y: number, z: number, r = 0.035) {
  p.glow(bulb(o), metreUVs(new THREE.SphereGeometry(r, 48, 32)).translate(x, y, z));
}
/** Open-bottomed spun metal dome with visible wall thickness and a rolled rim at y=0. */
function dome(r: number, h: number) {
  const outer = spline([[r - 0.002, 0.003], [r * 0.975, h * 0.25], [r * 0.87, h * 0.55], [r * 0.66, h * 0.8], [r * 0.4, h * 0.93], [0.022, h * 0.975], [0.012, h]], 32);
  const inner = outer.map(([x, y]): [number, number] => [Math.max(0.001, x - 0.005), y - 0.005]).reverse();
  return lathe([[r - 0.006, 0.003], [r - 0.0045, 0.0005], [r - 0.003, 0], [r - 0.001, 0.0008], ...outer, [0.001, h], ...inner], 96);
}

// ---------------------------------------------------------------- decor

function artTexture(accent: string): THREE.DataTexture {
  const w = 384, h = 512;
  const data = new Uint8Array(w * h * 4);
  const rand = rng(7);
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const colors = [accent, '#1f2f3f', '#d9a441', '#8a9a86', '#c9b59a'].map(hex);
  const shapes = colors.map((c, i) => ({ c, x: 0.2 + rand() * 0.6, y: 0.15 + i * 0.17, rx: 0.14 + rand() * 0.26, ry: 0.07 + rand() * 0.2, k: rand() * 6 }));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = hex('#ece5d8');
      const u = x / w, v = y / h;
      for (const s of shapes) {
        const du = (u - s.x) / s.rx, dv = (v - s.y) / s.ry;
        const edge = 1 + 0.16 * Math.sin(Math.atan2(dv, du) * 3 + s.k);
        if (du * du + dv * dv < edge * edge) c = c.map((q, i) => q * 0.12 + s.c[i] * 0.88);
      }
      const grain = (rand() - 0.5) * 12 + noise(u * 30, v * 40) * 4;
      data.set([...c.map((q) => Math.max(0, Math.min(255, q + grain))), 255], (y * w + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
const canvases = new Map<string, THREE.MeshPhysicalMaterial>();
function canvas(color: string) {
  let m = canvases.get(color);
  if (!m) canvases.set(color, (m = new THREE.MeshPhysicalMaterial({ map: artTexture(color), roughness: 0.75, userData: { unitUV: true } })));
  return m;
}
let screenMat: THREE.MeshPhysicalMaterial | undefined;
const screen = () => (screenMat ??= new THREE.MeshPhysicalMaterial({ color: 0x05060a, roughness: 0.08, clearcoat: 1 }));

/** Woven rug: thin pile with a rounded, slightly wavy edge and a darker border band. */
function rug(p: Parts, W: number, H: number, D: number, color: string) {
  const field = lib().rug(color);
  const band = lib().rug(`#${new THREE.Color(color).multiplyScalar(0.72).getHexString()}`);
  const ramp = [0, 0.0015, 0.004, 0.008, 0.014];
  /** grid lines: dense at the edge and at the two sides of the band */
  const lines = (len: number) => {
    const flat = Math.round(len / 0.025);
    const inner = len / 2 - 0.09;
    const edge = [...ramp, 0.05, 0.058, 0.09].map((d) => -len / 2 + d);
    const mid = Array.from({ length: flat - 1 }, (_, i) => -inner + (2 * inner * (i + 1)) / flat);
    return [...edge, ...mid, ...edge.map((v) => -v).reverse()];
  };
  const xs = lines(W), zs = lines(D);
  const g = sheet(xs.length - 1, zs.length - 1, (i, j) => {
    let x = xs[i], z = zs[zs.length - 1 - j];
    const inset = Math.min(W / 2 - Math.abs(x), D / 2 - Math.abs(z));
    const rise = Math.sqrt(Math.min(1, inset / 0.012));
    const pile = noise(x * 55, z * 55, 3) * 0.0012 + noise(x * 6, z * 6, 5) * 0.0014;
    const y = 0.001 + (H - 0.001) * rise + pile * Math.min(1, inset / 0.03);
    // a hand-finished edge is never ruler straight
    const wob = (1 - Math.min(1, inset / 0.1)) * (noise(x * 4, z * 4, 9) * 0.0035 + 0.0035);
    x -= Math.sign(x) * wob * Math.min(1, Math.abs(x) / (W / 2 - 0.1));
    z -= Math.sign(z) * wob * Math.min(1, Math.abs(z) / (D / 2 - 0.1));
    return [x, y, z];
  });
  const pos = g.getAttribute('position'), uv = g.getAttribute('uv');
  const split = [field, band].map(() => ({ position: [] as number[], uv: [] as number[], normal: [] as number[] }));
  const normal = g.getAttribute('normal');
  for (let i = 0; i < pos.count; i += 3) {
    let inset = 0;
    for (let k = i; k < i + 3; k++) inset += Math.min(W / 2 - Math.abs(pos.getX(k)), D / 2 - Math.abs(pos.getZ(k))) / 3;
    const to = split[inset < 0.014 || (inset > 0.049 && inset < 0.06) ? 1 : 0];
    for (let k = i; k < i + 3; k++) {
      to.position.push(pos.getX(k), pos.getY(k), pos.getZ(k));
      to.normal.push(normal.getX(k), normal.getY(k), normal.getZ(k));
      to.uv.push(uv.getX(k), uv.getY(k));
    }
  }
  [field, band].forEach((m, i) => {
    const part = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv'] as const) part.setAttribute(name, new THREE.Float32BufferAttribute(split[i][name], name === 'uv' ? 2 : 3));
    p.add(m, part);
  });
  // cut edge down to the floor
  const rim: V3[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => [sx * (W / 2 - 0.0035), 0.001, sz * (D / 2 - 0.0035)]);
  for (let i = 0; i < 4; i++) p.add(band, taper([rim[i], rim[(i + 1) % 4]], [0.001, 0.001], 2, 6));
}

/** Fiddle-leaf shaped leaf, base at origin, pointing +z, folded along the midrib. */
function leaf(len: number, width: number, curl: number) {
  return sheet(6, 10, (i, j) => {
    const s = (i / 6) * 2 - 1, t = j / 10;
    // narrow waist below a broad rounded tip
    const half = (width / 2) * Math.sin(PI * Math.min(0.985, 0.03 + t * 0.95)) ** 0.6 * (0.62 + 0.38 * Math.sin(PI * Math.min(1, t * 1.15) - 1.2) ** 2 + (t > 0.55 ? 0.18 : 0));
    const wave = 0.0035 * Math.sin(t * 11) * Math.abs(s);
    return [-s * half, Math.abs(s) * half * 0.35 - curl * t * t * len + wave, t * len];
  });
}

function plant(p: Parts, [W, H, D]: Dims, color: string) {
  const potR = Math.min(W, D) * 0.25, potH = Math.min(0.36, H * 0.24);
  p.add(ceramic(color), lathe([[0, 0], [potR * 0.72, 0], [potR * 0.78, 0.004], ...spline([[potR * 0.8, 0.012], [potR * 0.93, potH * 0.45], [potR, potH - 0.014]], 16),
    [potR * 0.995, potH - 0.004], [potR * 0.955, potH], [potR * 0.915, potH - 0.004], [potR * 0.89, potH - 0.05], [0, potH - 0.05]], 72));
  const rand = rng(23);
  const soil = paint('#2a1f16');
  p.add(soil, disc(potR * 0.9, 0.02).translate(0, potH - 0.055, 0));
  for (let i = 0; i < 70; i++) {
    const a = rand() * PI * 2, r = Math.sqrt(rand()) * potR * 0.84, s = 0.005 + rand() * 0.008;
    p.add(soil, metreUVs(new THREE.IcosahedronGeometry(s, 0)).translate(Math.sin(a) * r, potH - 0.035, Math.cos(a) * r));
  }
  const bark = lib().woodSolid('walnut', '#6b5138');
  const green = ['#2c4f22', '#38612a', '#47702f', '#557a34'].map((c) =>
    variant(paint(c), 'leaf', (m) => { m.side = THREE.DoubleSide; m.roughness = 0.38; }));
  const leaves: { m: Mat; g: THREE.BufferGeometry }[] = [];
  const top = H * 0.9;
  // one trunk and two side branches, each carrying its own leaves
  const stems = [
    { from: potH - 0.05, to: top, lean: [0, -0.02], bow: 0.025, count: 62, r: 0.017 },
    { from: potH + (H - potH) * 0.18, to: H * 0.74, lean: [W * 0.17, D * 0.08], bow: 0.02, count: 28, r: 0.009 },
    { from: potH + (H - potH) * 0.3, to: H * 0.8, lean: [-W * 0.13, D * 0.12], bow: -0.02, count: 26, r: 0.008 },
  ];
  let k = 0;
  for (const branch of stems) {
    const stem = (t: number): V3 => [
      Math.sin(t * 4) * branch.bow + branch.lean[0] * Math.sin(t * PI / 2),
      branch.from + t * (branch.to - branch.from),
      Math.cos(t * 3) * 0.02 - 0.02 + branch.lean[1] * t,
    ];
    p.add(bark, taper([0, 0.25, 0.5, 0.75, 1].map(stem), [branch.r, branch.r * 0.75, branch.r * 0.3], 24, 8));
    for (let i = 0; i < branch.count; i++, k++) {
      const u = i / (branch.count - 1);
      const t = 0.3 + 0.7 * u ** 0.85;
      const [sx, sy, sz] = stem(t);
      const len = (0.11 + rand() * 0.11) * (u > 0.94 ? 0.7 : 1);
      const yaw = k * 2.39996 + rand() * 0.5;
      const pitch = -0.15 - rand() * 0.7 - (u > 0.92 ? 0.8 : 0) + (u < 0.15 ? 0.5 : 0);
      const out = 0.02 + rand() * 0.08 * (1 - t * 0.6);
      const g = leaf(len, len * (0.6 + rand() * 0.14), 0.08 + rand() * 0.3).rotateZ((rand() - 0.5) * 1.1).rotateX(pitch).translate(0, 0.025, out).rotateY(yaw).translate(sx, sy, sz);
      leaves.push({ m: green[u > 0.85 ? 3 : Math.floor(rand() * 3)], g });
      p.add(bark, taper([[sx, sy - 0.02, sz], [sx + Math.sin(yaw) * out * 0.4, sy + 0.022, sz + Math.cos(yaw) * out * 0.4], [sx + Math.sin(yaw) * out, sy + 0.025, sz + Math.cos(yaw) * out]], [0.0035, 0.0018], 3, 4));
    }
  }
  // fit the crown to the requested box
  const all = new THREE.Box3();
  for (const { g } of leaves) { g.computeBoundingBox(); all.union(g.boundingBox!); }
  const sx = W / 2 / Math.max(-all.min.x, all.max.x), sz = D / 2 / Math.max(-all.min.z, all.max.z);
  const sy = (H - potH) / (all.max.y - potH);
  for (const { m, g } of leaves) {
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) * sx, potH + (pos.getY(i) - potH) * sy, pos.getZ(i) * sz);
    g.computeVertexNormals();
    p.add(m, g);
  }
  // extreme leaf tips define exactly ±W/2 and ±D/2 on the longer side; mirror them on the other
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const g = leaf(0.13, 0.085, 0.1);
    g.rotateY(Math.atan2(dx, dz));
    anchor(g, [dx || 0, null, dz || 0], [dx * W / 2, 0, dz * D / 2]);
    g.translate(0, H * (dx ? 0.68 : 0.58), 0);
    p.add(green[1], g);
  }
}

// ---------------------------------------------------------------- catalogue

interface Def {
  id: string;
  name: string;
  category: Category;
  dims: Dims;
  mount?: Mount;
  mountHeight?: number;
  light?: LightSpec;
  solid?: boolean;
  colors?: string[];
  make(p: Parts, dims: Dims, color: string, o: BuildOptions): void;
}

function asset({ make, mount = 'floor', ...def }: Def): ParametricAsset {
  return {
    ...def,
    mount,
    source: 'parametric',
    build(o) {
      const p = new Parts();
      make(p, o.dims, o.color ?? def.colors?.[0] ?? '#cccccc', o);
      return p.build();
    },
  };
}

const FABRICS = ['#b9b2a4', '#5e6b73', '#2f4a3c', '#a4573d', '#e4ddd0', '#2b2d31'];
const WOODS = ['#b98d5f', '#6b4a32', '#e9e5dc', '#2a2725'];
const PAINTS = ['#ece9e2', '#2c2e31', '#7d8b7a', '#b56a4c'];
const wood = (c: string) => lib().woodSolid('oak', c);
const brass = () => lib().metalFinish('brass');
const black = () => lib().metalFinish('black');
const steel = () => lib().metalFinish('steel');
const lamp = (kind: 'point' | 'spot', offset: V3, lumens: number, temperature = 2700, angle?: number): LightSpec =>
  ({ kind, offset, lumens, temperature, ...(angle ? { angle } : {}) });

export const PARAMETRIC: ParametricAsset[] = [
  asset({ id: 'sofa-3', name: 'Three-seat sofa', category: 'Seating', dims: [2.28, 0.88, 0.95], colors: FABRICS, make: (p, d, c) => sofa(p, d, c, 3, false) }),
  asset({ id: 'sofa-2', name: 'Two-seat sofa', category: 'Seating', dims: [1.66, 0.86, 0.92], colors: FABRICS, make: (p, d, c) => sofa(p, d, c, 2, false) }),
  asset({ id: 'sofa-chaise', name: 'Sectional with chaise', category: 'Seating', dims: [2.7, 0.86, 1.62], colors: FABRICS, make: (p, d, c) => sofa(p, d, c, 3, true) }),
  asset({ id: 'armchair', name: 'Armchair', category: 'Seating', dims: [0.86, 0.86, 0.9], colors: FABRICS, make: (p, d, c) => sofa(p, d, c, 1, false) }),
  asset({
    id: 'dining-chair', name: 'Dining chair', category: 'Seating', dims: [0.46, 0.82, 0.52], colors: WOODS,
    make(p, [W, H, D], c) {
      const m = wood(c), seat = 0.45;
      for (const s of [-1, 1]) {
        const x = s * (W / 2 - 0.023);
        p.add(m, taper([[x, 0.004, D / 2 - 0.022], [x - s * 0.006, seat * 0.55, D / 2 - 0.037], [x - s * 0.01, seat - 0.015, D / 2 - 0.045]], [0.0135, 0.018, 0.022]));
        // back leg and back post are one steam-bent piece
        p.add(m, taper([[x, 0.004, -D / 2 + 0.017], [x - s * 0.012, seat * 0.6, -D / 2 + 0.058], [x - s * 0.015, seat + 0.04, -D / 2 + 0.06], [x - s * 0.02, H * 0.8, -D / 2 + 0.032], [x - s * 0.022, H - 0.02, -D / 2 + 0.022]], [0.0135, 0.019, 0.022, 0.016, 0.0135], 48));
        p.box(m, 0.022, 0.045, D - 0.13, s * (W / 2 - 0.038), seat - 0.055, 0.005, 0.006);
        // side stretcher
        p.add(m, taper([[x - s * 0.006, 0.16, D / 2 - 0.032], [x - s * 0.008, 0.16, -D / 2 + 0.045]], [0.009, 0.009], 8, 10));
      }
      for (const z of [D / 2 - 0.045, -D / 2 + 0.062]) p.box(m, W - 0.07, 0.045, 0.02, 0, seat - 0.055, z, 0.006);
      p.box(m, W - 0.016, 0.032, D - 0.048, 0, seat - 0.016, 0.015, 0.014);
      p.soft(lib().fabric('#bdb2a0'), soft(W - 0.06, 0.048, D - 0.1, 0.023, 0.02, 0.003, 14, { puff: 0.008, wrinkle: 0.0022 }), (g) => g.translate(0, seat + 0.021, 0.025));
      p.add(m, anchor(chairBack(W - 0.05, 0.14, 0.022, 0.028), [0, 1, -1], [0, H, -D / 2]));
      p.add(m, chairBack(W - 0.07, 0.042, 0.016, 0.022).translate(0, seat + (H - seat) * 0.36, -D / 2 + 0.038));
    },
  }),
  asset({
    id: 'bar-stool', name: 'Bar stool', category: 'Seating', dims: [0.42, 0.75, 0.42], colors: WOODS,
    make(p, [W, H, D], c) {
      const m = wood(c);
      const w = Math.min(W, D);
      fourLegs(p, m, W, D, H - 0.04, 0.022, Math.min(W, D) * 0.21);
      p.add(black(), metreUVs(new THREE.TorusGeometry(w / 2 - 0.05, 0.009, 10, 48)).rotateX(PI / 2).translate(0, H * 0.32, 0));
      p.add(m, disc(w * 0.4, 0.05, 0.02).translate(0, H - 0.05, 0));
    },
  }),
  asset({
    id: 'office-chair', name: 'Office chair', category: 'Seating', dims: [0.66, 1.05, 0.64], colors: ['#2b2d31', '#5e6b73', '#8a4b3a', '#d8d2c6'],
    make(p, [W, H, D], c) {
      const fab = lib().fabric(c), m = black(), seat = 0.49;
      const R = Math.min(W, D) / 2 - 0.035;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * PI * 2;
        const x = Math.sin(a) * R, z = Math.cos(a) * R;
        p.add(m, taper([[0, 0.125, 0], [x * 0.5, 0.113, z * 0.5], [x, 0.082, z]], [0.03, 0.019, 0.015], 16, 12));
        p.add(m, leg([x, 0.045, z], [x, 0.082, z], 0.009));
        // twin-wheel caster under a little hood
        for (const s of [-1, 1]) p.add(m, disc(0.028, 0.014, 0.006, 24).rotateZ(PI / 2).translate(x + s * 0.01 + 0.007, 0.028, z));
        p.add(m, taper([[x - 0.02, 0.05, z], [x + 0.02, 0.05, z]], [0.012, 0.012], 4, 10));
      }
      p.add(m, lathe([[0, 0.09], [0.045, 0.092], [0.043, 0.135], [0.034, 0.145], [0.033, 0.27], [0, 0.27]]));
      p.add(steel(), leg([0, 0.26, 0], [0, seat - 0.11, 0], 0.022));
      p.box(m, 0.2, 0.045, 0.22, 0, seat - 0.11, 0, 0.018);
      const sw = W - 0.16;
      p.soft(fab, soft(sw, 0.095, D - 0.14, 0.046, 0.022, 0.0035, 16, { puff: 0.012, wrinkle: 0.0025 }), (g) => g.translate(0, seat - 0.048, 0.02));
      // back: a cushion wrapped to the spine, narrower at the top
      const bh = H - seat - 0.09;
      const back = soft(sw - 0.04, 0.055, bh, 0.027, 0.012, 0.0035, 18, { puff: 0.008 });
      for (const g of [back.geometry, ...back.piping]) {
        g.rotateX(PI / 2);
        const pos = g.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const u = pos.getY(i) / bh + 0.5, x = pos.getX(i) * (1 - 0.16 * u * u);
          const lumbar = 0.022 * Math.exp(-((u - 0.28) ** 2) * 18);
          pos.setXYZ(i, x, pos.getY(i), pos.getZ(i) + 0.045 * (x / (sw / 2)) ** 2 + lumbar);
        }
        g.computeVertexNormals();
      }
      p.soft(fab, back, () => {}, { side: [0, 1, -1], to: [0, H, -D / 2] });
      const zb = -D / 2 + 0.035;
      p.add(m, taper([[0, seat - 0.11, -0.05], [0, seat - 0.11, zb + 0.05], [0, seat - 0.02, zb + 0.005], [0, seat + bh * 0.55, zb + 0.015]], [0.022, 0.022, 0.018, 0.012], 32, 12));
      for (const s of [-1, 1]) {
        const x = s * (W / 2 - 0.035);
        p.add(m, taper([[s * 0.08, seat - 0.11, -0.02], [x - s * 0.04, seat - 0.105, -0.03], [x, seat - 0.02, -0.035], [x, seat + 0.15, -0.015]], [0.017, 0.017, 0.015, 0.014], 24, 12));
        p.box(m, 0.07, 0.032, 0.27, x, seat + 0.165, 0.015, 0.016);
      }
    },
  }),
  asset({
    id: 'bench', name: 'Upholstered bench', category: 'Seating', dims: [1.2, 0.47, 0.4], colors: FABRICS,
    make(p, [W, H, D], c) {
      const m = WOOD_LEG();
      p.box(m, W - 0.02, 0.05, D - 0.02, 0, H - 0.105, 0, 0.008);
      p.soft(lib().fabric(c), soft(W, 0.085, D, 0.036, 0.018, 0.0035, 16, { puff: 0.007, wrinkle: 0.0025 }), (g) => g.translate(0, H - 0.0425, 0));
      fourLegs(p, m, W - 0.06, D - 0.04, H - 0.12, 0.024, 0.025);
    },
  }),

  asset({ id: 'coffee-table', name: 'Coffee table', category: 'Tables', dims: [0.9, 0.45, 0.55], colors: WOODS, make: (p, d, c) => table(p, d, wood(c), 0.028, true) }),
  asset({
    id: 'side-table', name: 'Round side table', category: 'Tables', dims: [0.45, 0.55, 0.45], colors: PAINTS,
    make(p, [W, H, D], c) {
      const m = paint(c), r = Math.min(W, D) / 2;
      p.add(m, disc(r, 0.022, 0.006).translate(0, H - 0.022, 0));
      p.add(m, leg([0, 0.02, 0], [0, H - 0.02, 0], 0.025));
      p.add(m, disc(r * 0.6, 0.022, 0.008));
      if (W !== D) fourLegs(p, m, W, D, H - 0.02, 0.012, 0.06);
    },
  }),
  asset({ id: 'dining-table', name: 'Dining table', category: 'Tables', dims: [1.4, 0.75, 0.78], colors: WOODS, make: (p, d, c) => table(p, d, wood(c), 0.032, false) }),
  asset({
    id: 'round-table', name: 'Round dining table', category: 'Tables', dims: [1.05, 0.75, 1.05], colors: WOODS,
    make(p, [W, H, D], c) {
      const m = wood(c), r = Math.min(W, D) / 2;
      if (W === D) p.add(m, disc(r, 0.03, 0.01, 64).translate(0, H - 0.03, 0));
      else {
        // oval top
        const g = disc(r, 0.03, 0.01, 64).scale(W / (2 * r), 1, D / (2 * r));
        g.computeVertexNormals();
        p.add(m, metreUVs(g).translate(0, H - 0.03, 0));
      }
      p.add(m, lathe(spline([[0.075, 0.035], [0.055, H * 0.42], [0.066, H - 0.11], [0.1, H - 0.055], [0.18, H - 0.03]], 40), 72));
      p.add(m, lathe([[0, 0], [r * 0.5, 0], [r * 0.52, 0.004], [r * 0.52, 0.015], ...spline([[r * 0.505, 0.021], [r * 0.38, 0.033], [0.072, 0.05]], 16)], 72));
    },
  }),
  asset({
    id: 'desk', name: 'Desk', category: 'Tables', dims: [1.4, 0.75, 0.65], colors: WOODS,
    make(p, [W, H, D], c) {
      const m = wood(c), metal = black();
      p.box(m, W, 0.028, D, 0, H - 0.014, 0, 0.007);
      for (const s of [-1, 1]) {
        const x = s * (W / 2 - 0.06);
        for (const z of [-D / 2 + 0.05, D / 2 - 0.05]) p.box(metal, 0.04, H - 0.028, 0.04, x, (H - 0.028) / 2, z, 0.006);
        p.box(metal, 0.04, 0.03, D - 0.14, x, H - 0.043, 0);
      }
      p.box(metal, W - 0.16, 0.04, 0.02, 0, H - 0.1, -D / 2 + 0.05);
      const dw = Math.min(0.45, W * 0.35);
      p.box(m, dw, 0.09, D - 0.1, W / 2 - 0.09 - dw / 2, H - 0.075, -0.01);
      p.box(m, dw - 0.008, 0.082, 0.018, W / 2 - 0.09 - dw / 2, H - 0.075, D / 2 - 0.05);
      p.box(steel(), 0.12, 0.01, 0.018, W / 2 - 0.09 - dw / 2, H - 0.06, D / 2 - 0.033);
    },
  }),
  asset({
    id: 'nightstand', name: 'Nightstand', category: 'Storage', dims: [0.45, 0.55, 0.4], colors: WOODS,
    make: (p, d, c) => cabinet(p, d, wood(c), brass(), { legs: 0.16, rows: [1, 1], cols: 1, handle: 'knob' }),
  }),

  asset({ id: 'bookcase-low', name: 'Low bookcase', category: 'Storage', dims: [0.8, 1.06, 0.28], colors: ['#e9e5dc', ...WOODS], make: (p, d, c) => bookcase(p, d, wood(c)) }),
  asset({ id: 'bookcase-tall', name: 'Tall bookcase', category: 'Storage', dims: [0.8, 2.02, 0.28], colors: ['#e9e5dc', ...WOODS], make: (p, d, c) => bookcase(p, d, wood(c)) }),
  asset({
    id: 'cube-shelf', name: 'Cube shelving 4×4', category: 'Storage', dims: [1.47, 1.47, 0.39], colors: ['#e9e5dc', ...WOODS],
    make(p, [W, H, D], c) {
      const m = wood(c), o = 0.038, t = 0.016, n = 4;
      const nx = Math.max(1, Math.round(W / 0.37)), ny = Math.max(1, Math.round(H / 0.37));
      for (const s of [-1, 1]) p.box(m, o, H, D, s * (W / 2 - o / 2), H / 2, 0);
      p.box(m, W - 2 * o, o, D, 0, o / 2, 0);
      p.box(m, W - 2 * o, o, D, 0, H - o / 2, 0);
      const cw = (W - 2 * o) / nx, ch = (H - 2 * o) / ny;
      for (let i = 1; i < nx; i++) p.box(m, t, H - 2 * o, D - 0.004, -W / 2 + o + i * cw, H / 2, 0, 0.002);
      for (let j = 1; j < ny; j++) p.box(m, W - 2 * o, t, D - 0.006, 0, o + j * ch, 0, 0.002);
      const rand = rng(n);
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          const x0 = -W / 2 + o + i * cw + t / 2, y = o + j * ch + (j ? t / 2 : 0), w = cw - t;
          const r = rand();
          if (r < 0.4) bookRow(p, rand, x0 + 0.01, x0 + w * (0.6 + rand() * 0.4), y, ch - 0.05, D - 0.08, D / 2 - 0.03);
          else if (r < 0.52) p.box(lib().fabric('#a89a84'), w - 0.02, ch - 0.05, D - 0.04, x0 + w / 2, y + (ch - 0.05) / 2, 0.005, 0.02);
          else if (r < 0.64) p.add(ceramic('#d8cfc0'), lathe([[0, 0], [0.045, 0], ...spline([[0.052, 0.008], [0.07, 0.065], [0.045, 0.125], [0.024, 0.16], [0.032, 0.188]], 24), [0.028, 0.19], [0.021, 0.182]]).translate(x0 + w / 2, y, 0));
        }
      }
    },
  }),
  asset({
    id: 'dresser', name: 'Chest of drawers', category: 'Storage', dims: [1.2, 0.82, 0.48], colors: WOODS,
    make: (p, d, c) => cabinet(p, d, wood(c), brass(), { legs: 0.12, rows: [1.15, 1, 0.85], cols: 2, handle: 'bar' }),
  }),
  asset({
    id: 'tv-unit', name: 'TV unit', category: 'Storage', dims: [1.8, 0.5, 0.42], colors: WOODS,
    make: (p, d, c) => cabinet(p, d, wood(c), black(), { legs: 0.14, rows: [1], cols: 3, handle: 'bar' }),
  }),
  asset({
    id: 'wardrobe', name: 'Wardrobe', category: 'Storage', dims: [1.0, 2.1, 0.6], colors: ['#e9e5dc', ...WOODS],
    make: (p, d, c) => cabinet(p, d, wood(c), steel(), { legs: 0.08, rows: [1], cols: 2, handle: 'tall' }),
  }),

  asset({ id: 'bed-double', name: 'Double bed', category: 'Beds', dims: [1.5, 1.05, 2.13], colors: FABRICS, make: (p, d, _c, o) => bed(p, d, o) }),
  asset({ id: 'bed-queen', name: 'Queen bed', category: 'Beds', dims: [1.7, 1.1, 2.15], colors: FABRICS, make: (p, d, _c, o) => bed(p, d, o) }),
  asset({ id: 'bed-single', name: 'Single bed', category: 'Beds', dims: [1.0, 0.95, 2.1], colors: FABRICS, make: (p, d, _c, o) => bed(p, d, o) }),

  asset({
    id: 'floor-lamp', name: 'Floor lamp', category: 'Lighting', dims: [0.42, 1.6, 0.42], colors: ['#eee6d6', '#c9b79a', '#8a5a48'],
    light: lamp('point', [0, 1.45, 0], 800),
    make(p, [W, H, D], _c, o) {
      const r = Math.min(W, D) / 2, y = H * (1.45 / 1.6), m = brass();
      p.add(m, disc(r * 0.68, 0.025, 0.01));
      p.add(m, leg([0, 0.02, 0], [0, y - 0.04, 0], 0.011));
      globe(p, o, 0, y, 0);
      drumShade(p, o, 0, H - 0.29, 0, r * 0.82, r, 0.29);
      // shade spider
      p.box(m, r * 1.65, 0.004, 0.004, 0, H - 0.008, 0, 0.001);
      p.add(m, leg([0, y, 0], [0, H - 0.006, 0], 0.003));
      if (W !== D) p.add(m, disc(0.02, 0.006).translate(0, 0, D / 2 - 0.02), disc(0.02, 0.006).translate(W / 2 - 0.02, 0, 0));
    },
  }),
  asset({
    id: 'arc-lamp', name: 'Arc floor lamp', category: 'Lighting', dims: [1.2, 1.9, 0.38],
    light: lamp('point', [0.41, 1.45, 0], 900),
    make(p, [W, H, D], _c, o) {
      const r = D / 2, m = steel();
      const bx = -W / 2 + 0.16, sx = W / 2 - r, rim = H * (1.47 / 1.9);
      p.add(black(), disc(0.16, 0.05, 0.015).translate(bx, 0, 0));
      p.add(m, tube([[bx, 0.04, 0], [bx, H * 0.6, 0], [bx + (sx - bx) * 0.12, H * 0.87, 0], [bx + (sx - bx) * 0.45, H - 0.013, 0], [bx + (sx - bx) * 0.8, H * 0.95, 0], [sx, rim + 0.17, 0]], 0.012, false, 96, 10));
      p.add(m, dome(r, 0.18).translate(sx, rim, 0));
      globe(p, o, sx, H * (1.45 / 1.9), 0, 0.045);
    },
  }),
  asset({
    id: 'table-lamp', name: 'Table lamp', category: 'Lighting', dims: [0.32, 0.5, 0.32], mount: 'surface', colors: ['#eee6d6', '#c9b79a', '#6c7a72'],
    light: lamp('point', [0, 0.38, 0], 450),
    make(p, [W, H, D], _c, o) {
      const r = Math.min(W, D) / 2;
      p.add(ceramic('#b9ab95'), lathe([[0, 0], [r * 0.38, 0], [r * 0.42, 0.003], ...spline([[r * 0.45, 0.012], [r * 0.6, H * 0.17], [r * 0.46, H * 0.35], [0.03, H * 0.44], [0.019, H * 0.465]], 40), [0, H * 0.47]], 72));
      p.add(brass(), leg([0, H * 0.46, 0], [0, H * 0.72, 0], 0.007));
      globe(p, o, 0, H * 0.76, 0, 0.03);
      drumShade(p, o, 0, H * 0.58, 0, r * 0.72, r, H * 0.42);
      if (W !== D) p.add(brass(), disc(0.015, 0.004).translate(0, 0, D / 2 - 0.015), disc(0.015, 0.004).translate(W / 2 - 0.015, 0, 0));
    },
  }),
  asset({
    id: 'pendant', name: 'Pendant lamp', category: 'Lighting', dims: [0.45, 1.0, 0.45], mount: 'ceiling', colors: ['#2c2e31', '#ece9e2', '#7d8b7a', '#b56a4c'],
    light: { ...lamp('spot', [0, -0.955, 0], 900), angle: 150, shaded: true },
    make(p, [W, H, D], c, o) {
      const r = Math.min(W, D) / 2, h = 0.22;
      p.add(black(), disc(0.06, 0.025, 0.008).translate(0, -0.025, 0));
      p.add(black(), leg([0, -H + h - 0.01, 0], [0, -0.02, 0], 0.004));
      const shade = dome(r, h).translate(0, -H, 0);
      if (W !== D) shade.scale(W / (2 * r), 1, D / (2 * r));
      p.add(doubleSided(paint(c)), shade);
      globe(p, o, 0, -H * 0.955, 0, 0.04);
    },
  }),
  asset({
    id: 'spot-bar', name: 'Ceiling spot bar', category: 'Lighting', dims: [0.8, 0.16, 0.1], mount: 'ceiling', colors: ['#2c2e31', '#ece9e2'],
    light: lamp('spot', [0, -0.165, 0], 1100, 3000, 100),
    make(p, [W, H, D], c, o) {
      const m = paint(c), r = Math.min(D / 2, 0.045);
      p.box(m, W, 0.025, D, 0, -0.0125, 0, 0.008);
      for (const x of [-W / 2 + r + 0.02, 0, W / 2 - r - 0.02]) {
        p.add(m, leg([x, -H + 0.09, 0], [x, -0.02, 0], 0.01));
        p.add(doubleSided(m), lathe([[r, 0], [r, 0.085], [r * 0.6, 0.1], [0, 0.1]]).translate(x, -H, 0));
        p.glow(bulb(o), disc(r * 0.8, 0.006).translate(x, -H + 0.004, 0));
      }
    },
  }),
  asset({
    id: 'downlight', name: 'Downlight', category: 'Lighting', dims: [0.12, 0.03, 0.12], mount: 'ceiling',
    light: lamp('spot', [0, -0.035, 0], 600, 3000, 110),
    make(p, [W, H, D], _c, o) {
      const r = Math.min(W, D) / 2;
      const ring = lathe([[r * 0.7, 0], [r, 0], [r, H * 0.5], [r * 0.9, H], [r * 0.7, H], [r * 0.7, 0]]).translate(0, -H, 0);
      if (W !== D) ring.scale(W / (2 * r), 1, D / (2 * r));
      p.add(doubleSided(paint('#f2f0ec')), ring);
      p.glow(bulb(o), disc(r * 0.7, 0.004).translate(0, -H + 0.001, 0));
    },
  }),
  asset({
    id: 'sconce', name: 'Wall sconce', category: 'Lighting', dims: [0.18, 0.3, 0.2], mount: 'wall', mountHeight: 1.6, colors: ['#eee6d6', '#c9b79a'],
    light: lamp('point', [0, 0.06, 0.11], 400),
    make(p, [W, H, D], _c, o) {
      const m = brass(), r = Math.min(W / 2, D * 0.45), z = D - r, y = H * 0.2;
      p.add(m, disc(0.045, 0.018, 0.006).rotateX(PI / 2).translate(0, -H / 2 + 0.045, 0));
      p.add(m, tube([[0, -H / 2 + 0.045, 0.012], [0, -H / 2 + 0.05, z * 0.75], [0, -H * 0.2, z], [0, y - 0.03, z]], 0.007));
      globe(p, o, 0, y, z, 0.028);
      drumShade(p, o, 0, H / 2 - 0.17, z, r * 0.75, r, 0.17);
      if (r < W / 2) p.box(m, W, 0.012, 0.012, 0, -H / 2 + 0.045, 0.006);
    },
  }),

  asset({
    id: 'rug', name: 'Rug', category: 'Decor', dims: [2.0, 0.01, 1.4], solid: false, colors: ['#cbbfa8', '#8e5a48', '#4f6069', '#d9d5cc', '#3c3a38'],
    make(p, [W, H, D], c) {
      rug(p, W, H, D, c);
    },
  }),
  asset({ id: 'plant-fiddle', name: 'Fiddle-leaf fig', category: 'Decor', dims: [0.7, 1.5, 0.7], colors: ['#d8d0c2', '#a8583c', '#2c2e31'], make: (p, d, c) => plant(p, d, c) }),
  asset({
    id: 'framed-art', name: 'Framed artwork', category: 'Decor', dims: [0.6, 0.8, 0.035], mount: 'wall', mountHeight: 1.55, colors: ['#b5543b', '#3f6673', '#6f7d4f'],
    make(p, [W, H, D], c) {
      const f = lib().woodSolid('black'), b = 0.025;
      for (const s of [-1, 1]) {
        p.box(f, W, b, D, 0, s * (H / 2 - b / 2), D / 2, 0.003);
        p.box(f, b, H - 2 * b, D, s * (W / 2 - b / 2), 0, D / 2, 0.003);
      }
      p.box(paint('#f4f1ea'), W - 2 * b, H - 2 * b, 0.008, 0, 0, D * 0.35, 0.001);
      // picture UVs are 0–1, not metres
      const pic = new THREE.PlaneGeometry(W * 0.72, H * 0.76).toNonIndexed().translate(0, 0, D * 0.35 + 0.0046);
      p.add(canvas(c), pic);
    },
  }),
  asset({
    id: 'wall-mirror', name: 'Wall mirror', category: 'Decor', dims: [0.6, 1.5, 0.035], mount: 'wall', mountHeight: 1.3, colors: WOODS,
    make(p, [W, H, D], c) {
      const f = wood(c), b = 0.03;
      for (const s of [-1, 1]) {
        p.box(f, W, b, D, 0, s * (H / 2 - b / 2), D / 2, 0.006);
        p.box(f, b, H - 2 * b, D, s * (W / 2 - b / 2), 0, D / 2, 0.006);
      }
      const silver = variant(lib().metalFinish('chrome'), 'mirror', (m) => { m.color.set('#eef1f0'); m.roughness = 0.015; m.roughnessMap = null; m.normalMap = null; m.map = null; });
      p.box(silver, W - 2 * b, H - 2 * b, 0.006, 0, 0, D * 0.5, 0.001);
    },
  }),
  asset({
    id: 'curtains', name: 'Curtains', category: 'Decor', dims: [1.8, 2.4, 0.14], mount: 'wall', mountHeight: 1.25, solid: false, colors: ['#ded7c9', '#7b8a8c', '#a4573d', '#46523f'],
    make(p, [W, H, D], c) {
      const fab = doubleSided(lib().fabric(c)), m = black();
      const R = 0.022, rodZ = D - R, rodY = H / 2 - R;
      p.add(m, leg([0, -(W / 2 - 0.04), 0], [0, W / 2 - 0.04, 0], 0.011).rotateZ(PI / 2).translate(0, rodY, rodZ));
      for (const s of [-1, 1]) {
        p.add(m, metreUVs(new THREE.SphereGeometry(R, 24, 16)).translate(s * (W / 2 - R), rodY, rodZ));
        p.box(m, 0.02, 0.02, rodZ, s * (W / 2 - 0.08), rodY, rodZ / 2);
        const pw = W * 0.3, folds = Math.max(3, Math.round(pw / 0.1));
        const amp = Math.min(0.052, D * 0.34), top = rodY - 0.018;
        const cz = Math.min(rodZ - 0.004, D - amp - 0.012);
        const nu = folds * 20, nv = 48;
        const drape = sheet(nu, nv, (i, j) => {
          const u = i / nu, v = j / nv; // v: 0 at the hem
          const low = 1 - v;
          // regular pleats at the heading that wander, merge and deepen on the way down
          const phase = u * folds * PI * 2 + low * (noise(u * 4, v * 1.6, s + 3) * 2.2) + Math.min(1, low * 3) * noise(u * 9, v * 3, s + 8) * 0.7;
          const wave = Math.sin(phase) * 0.82 + Math.sin(phase * 2 + 1.3) * 0.12 * low + noise(u * 13, v * 4, s) * 0.12 * low;
          const depth = amp * (0.42 + 0.46 * Math.min(1, low * 2.2) + 0.12 * noise(u * 3, v * 2, s + 1));
          const spread = pw * (1 - u) * (1 + 0.1 * low * v * 4 + 0.07 * low ** 2);
          const x = s * (W / 2 - 0.05 - spread + Math.cos(phase) * 0.008 * low);
          return [x, -H / 2 + v * (top + H / 2) + (j === 0 ? Math.sin(phase) * 0.004 : 0), cz + depth * wave];
        });
        p.add(fab, drape);
        for (let i = 0; i < folds; i++) {
          p.add(m, metreUVs(new THREE.TorusGeometry(0.017, 0.003, 8, 24)).rotateY(PI / 2).translate(s * (W / 2 - 0.05 - pw * ((i + 0.5) / folds)), rodY, rodZ));
        }
      }
    },
  }),
  asset({
    id: 'tv', name: 'Television 55″', category: 'Decor', dims: [1.23, 0.77, 0.26], mount: 'surface',
    make(p, [W, H, D]) {
      const m = black(), stand = 0.06, ph = H - stand;
      p.box(m, W, ph, 0.035, 0, stand + ph / 2, 0, 0.005);
      p.box(screen(), W - 0.016, ph - 0.022, 0.003, 0, stand + ph / 2 + 0.003, 0.0178, 0.001);
      p.box(m, W * 0.6, ph * 0.5, 0.025, 0, stand + ph * 0.35, -0.028, 0.01);
      for (const s of [-1, 1]) {
        p.box(m, 0.025, 0.012, D, s * W * 0.33, 0.006, 0, 0.004);
        p.box(m, 0.025, stand + 0.04, 0.018, s * W * 0.33, stand / 2 + 0.02, -0.02, 0.004);
      }
    },
  }),
  asset({
    id: 'vase', name: 'Ceramic vase', category: 'Decor', dims: [0.18, 0.32, 0.18], mount: 'surface', colors: ['#d8cfc0', '#2f4a55', '#a8583c', '#1f1f1f'],
    make(p, [W, H, D], c) {
      const r = Math.min(W, D) / 2;
      const outer = spline([[r * 0.62, 0.006], [r * 0.92, H * 0.18], [r, H * 0.36], [r * 0.82, H * 0.6], [r * 0.4, H * 0.77], [r * 0.32, H * 0.87], [r * 0.46, H - 0.004]], 40);
      const g = lathe([[0, 0], [r * 0.55, 0], [r * 0.6, 0.002], ...outer, [r * 0.445, H], [r * 0.41, H - 0.001], [r * 0.385, H - 0.005],
        ...spline([[r * 0.26, H * 0.87], [r * 0.3, H * 0.78], [r * 0.72, H * 0.56]], 16), [0, H * 0.5]], 96);
      if (W !== D) g.scale(W / (2 * r), 1, D / (2 * r));
      p.add(doubleSided(ceramic(c)), g);
    },
  }),
  asset({
    id: 'book-stack', name: 'Book stack', category: 'Decor', dims: [0.25, 0.11, 0.19], mount: 'surface', colors: BOOKS,
    make(p, [W, H, D], c) {
      const hs = [0.4, 0.34, 0.26], covers = [c, '#d9cfba', '#1f3a4d'];
      let y = 0;
      hs.forEach((f, i) => {
        const h = H * f, w = W * (1 - i * 0.09), d = D * (1 - i * 0.07), x = i === 1 ? 0.008 : 0;
        const m = paint(covers[i]);
        for (const yy of [y + 0.0018, y + h - 0.0018]) p.box(m, w, 0.0036, d, x, yy, 0, 0.0012);
        p.box(m, 0.006, h, d, x - w / 2 + 0.003, y + h / 2, 0, 0.0025);
        p.box(paint('#eee5cc'), w - 0.012, h - 0.006, d - 0.008, x, y + h / 2, 0, 0.001);
        y += h;
      });
    },
  }),
];
