/**
 * Built-in fixtures. Each is modelled in asset space (centred on x/z, y = 0 at the bottom,
 * front +z) so that its bounding box is exactly `size`.
 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Fixture, SurfaceMaterial } from './schema.ts';
import type { MaterialLibrary } from '../materials/types.ts';
import { clean } from '../catalog/geometry.ts';
import { boxMesh, glassMesh, metricUVs, shadowed } from './geometry.ts';

const GAP = 0.003;

/** Black ceramic-glass hob: a dark, smooth surface with only a faint reflection. */
let hobGlass: THREE.MeshPhysicalMaterial | undefined;
const glassCeramic = () => (hobGlass ??= new THREE.MeshPhysicalMaterial({ color: '#0b0c0e', roughness: 0.12, metalness: 0, specularIntensity: 0.35 }));

/** Emissive surfaces, in physical units / 1000. Deliberately not `userData.emitter`: the light probes must see them. */
let mirrorGlow: THREE.MeshPhysicalMaterial | undefined;
let stripGlow: THREE.MeshPhysicalMaterial | undefined;
const glow = (color: string, emissive: string, emissiveIntensity: number) =>
  new THREE.MeshPhysicalMaterial({ color, emissive, emissiveIntensity, roughness: 0.6 });

let silvered: THREE.MeshPhysicalMaterial | undefined;
const mirror = () => (silvered ??= new THREE.MeshPhysicalMaterial({ color: '#e8ecec', metalness: 1, roughness: 0.015 }));

let matte: THREE.MeshPhysicalMaterial | undefined;
const blackSatin = () => (matte ??= new THREE.MeshPhysicalMaterial({ color: '#141415', roughness: 0.38, metalness: 0.2 }));

const lacquers = new WeakMap<THREE.Material, THREE.MeshPhysicalMaterial>();
/** High-gloss version of a finish: smooth clear coat, no orange-peel. */
function lacquer(source: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  let m = lacquers.get(source);
  if (!m) {
    m = source.clone();
    Object.assign(m, { roughness: 0.28, roughnessMap: null, normalMap: null, clearcoat: 1, clearcoatRoughness: 0.04 });
    lacquers.set(source, m);
  }
  return m;
}

interface Kit {
  group: THREE.Group;
  fixture: Fixture;
  w: number;
  h: number;
  d: number;
  lib: MaterialLibrary;
  /** The fixture's own finish, honouring `color` / `material`. */
  body: (kind: SurfaceMaterial, color: string) => THREE.MeshPhysicalMaterial;
  metal: THREE.MeshPhysicalMaterial;
  dark: THREE.MeshPhysicalMaterial;
  /** Box given by its min/max extents. */
  box: (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, material: THREE.Material, radius?: number) => THREE.Mesh;
  mesh: (geometry: THREE.BufferGeometry, material: THREE.Material) => THREE.Mesh;
  rod: (a: [number, number, number], b: [number, number, number], radius: number, material: THREE.Material) => THREE.Mesh;
}

/** Bar handle whose outer face is at `front`, standing on a face at `face`. */
function handle(k: Kit, x: number, y: number, face: number, front: number, length: number, vertical: boolean) {
  const t = 0.01;
  const [lx, ly] = vertical ? [t, length] : [length, t];
  k.box(x - lx / 2, x + lx / 2, y - ly / 2, y + ly / 2, front - t, front, k.metal, 0.004);
  for (const s of [-1, 1]) {
    const px = vertical ? x : x + s * (length / 2 - 0.015);
    const py = vertical ? y + s * (length / 2 - 0.015) : y;
    k.box(px - 0.004, px + 0.004, py - 0.004, py + 0.004, face, front - t, k.metal, 0);
  }
}

/** Door/drawer modules of roughly 0.45–0.6 m. */
const columns = (width: number) => Math.max(1, Math.round(width / 0.52));
const CHANNEL = 0.028;

/**
 * One door or drawer front, from `face` (carcass) forward. `handles` decides between a bar pull
 * reaching `front`, a shadow-gap channel along the top edge, or nothing.
 */
function panel(k: Kit, x0: number, x1: number, y0: number, y1: number, face: number, front: number, material: THREE.Material, pull: { x: number; y: number; length: number; vertical: boolean }) {
  const { handles } = k.fixture;
  const top = handles === 'channel' ? y1 - Math.min(CHANNEL, (y1 - y0) * 0.2) : y1;
  k.box(x0, x1, y0, top, face, face + 0.018, material, 0.0025);
  if (handles === 'bar') handle(k, pull.x, pull.y, face + 0.018, front, pull.length, pull.vertical);
}

/** Cabinet fronts split into columns with 3 mm gaps; an optional drawer row on top. */
function fronts(k: Kit, x0: number, x1: number, y0: number, y1: number, face: number, front: number, material: THREE.Material, drawer: number, handleAt: 'top' | 'bottom' | 'middle') {
  // dark carcass behind the doors, so the gaps and channels read as shadow lines
  k.box(x0 + 0.002, x1 - 0.002, y0 + 0.002, y1 - 0.002, face, face + 0.001, k.dark, 0);
  const cols = columns(x1 - x0);
  const width = (x1 - x0) / cols;
  for (let i = 0; i < cols; i++) {
    const a = x0 + i * width + GAP / 2;
    const b = a + width - GAP;
    let top = y1 - GAP / 2;
    if (drawer > 0) {
      panel(k, a, b, top - drawer, top, face, front, material, { x: (a + b) / 2, y: top - drawer / 2, length: Math.min(0.16, width * 0.5), vertical: false });
      top -= drawer + GAP;
    }
    const bottom = y0 + GAP / 2;
    const length = Math.min(0.18, (top - bottom) * 0.4);
    const y = handleAt === 'top' ? top - 0.05 - length / 2 : handleAt === 'bottom' ? bottom + 0.05 + length / 2 : (top + bottom) / 2;
    panel(k, a, b, bottom, top, face, front, material, { x: i % 2 ? a + 0.04 : b - 0.04, y, length, vertical: true });
  }
}

function cabinet(k: Kit, type: 'base-cabinet' | 'island' | 'wall-cabinet' | 'tall-cabinet') {
  const { w, h, d } = k;
  const base = k.body('paint', type === 'wall-cabinet' ? '#f1efe9' : '#d9d6cd');
  const mat = k.fixture.gloss ? lacquer(base) : base;
  const counter = type === 'base-cabinet' || type === 'island';
  const inset = type === 'island' ? 0.02 : 0;
  const toe = type === 'wall-cabinet' ? 0 : Math.min(0.1, h * 0.15);
  const slab = Math.min(0.025, h * 0.1);
  const top = counter ? h - slab : h;
  const bar = k.fixture.handles === 'bar';
  // without bar pulls the fronts themselves are the deepest part (2 cm behind a counter's edge)
  const face = bar ? d / 2 - 0.045 : d / 2 - 0.018 - (counter ? 0.02 : 0);
  const back = -d / 2 + inset;
  const front = counter ? d / 2 - 0.004 : d / 2;
  if (toe) k.box(-w / 2 + inset, w / 2 - inset, 0, toe, back, face - 0.05, k.dark, 0);
  k.box(-w / 2 + inset, w / 2 - inset, toe, top, back, face, mat, 0.002);
  if (counter) k.box(-w / 2, w / 2, top, h, -d / 2, d / 2, k.lib.surface('ceramic', '#ecebe7'), 0.003);
  if (type === 'tall-cabinet') {
    const split = toe + (top - toe) * 0.6;
    fronts(k, -w / 2, w / 2, toe, split, face, front, mat, 0, 'top');
    fronts(k, -w / 2, w / 2, split, top, face, front, mat, 0, 'bottom');
  } else {
    fronts(k, -w / 2 + inset, w / 2 - inset, toe, top, face, front, mat, counter ? Math.min(0.15, (top - toe) * 0.25) : 0, counter ? 'top' : 'bottom');
  }
}

/** Curved tap: an upright, a half circle towards +z and a short spout. Its top is exactly `top`. */
function tap(k: Kit, x: number, z: number, base: number, top: number, reach: number, material: THREE.Material = k.metal) {
  const r = 0.016;
  const bend = Math.min(reach / 2, (top - base - r) * 0.5);
  const spring = top - r - bend;
  const path = new THREE.CurvePath<THREE.Vector3>();
  path.add(new THREE.LineCurve3(new THREE.Vector3(x, base, z), new THREE.Vector3(x, spring, z)));
  const at = (a: number) => new THREE.Vector3(x, spring + Math.sin(a) * bend, z + bend - Math.cos(a) * bend);
  for (let i = 0; i < 12; i++) path.add(new THREE.LineCurve3(at((i / 12) * Math.PI), at(((i + 1) / 12) * Math.PI)));
  path.add(new THREE.LineCurve3(at(Math.PI), new THREE.Vector3(x, spring - bend * 0.35, z + 2 * bend)));
  k.mesh(new THREE.TubeGeometry(path, 96, r, 24), material);
  k.rod([x, base, z], [x, base + 0.055, z], 0.024, material);
  // single lever on the side of the body
  k.rod([x, base + 0.04, z], [x + 0.052, base + 0.052, z], 0.007, material);
}

function roundedRect<T extends THREE.Path>(path: T, x0: number, x1: number, y0: number, y1: number, r: number): T {
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0);
  path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r);
  path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1);
  path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r);
  path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/**
 * A hollow rounded basin filling x0..x1 / z0..z1 / y0..y1, open at the top.
 * `rim` is the wall width, `floor` the thickness of the bottom.
 */
function basin(k: Kit, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, rim: number, floor: number, radius: number, material: THREE.Material, taper = 0) {
  const bevel = Math.min(0.022, rim * 0.4, (y1 - y0) / 4);
  // Shape y is -z once the extrusion is stood upright.
  const outer = roundedRect(new THREE.Shape(), x0, x1, -z1, -z0, radius);
  const inner = Math.max(radius - rim, 0.01);
  outer.holes.push(roundedRect(new THREE.Path(), x0 + rim, x1 - rim, -z1 + rim, -z0 - rim, inner));
  const walls = new THREE.ExtrudeGeometry(outer, { depth: y1 - y0 - 2 * bevel, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 6, curveSegments: 20 });
  walls.rotateX(-Math.PI / 2).translate(0, y0 + bevel, 0);
  // draw the walls in towards the foot
  const pos = walls.getAttribute('position');
  for (let i = 0; taper > 0 && i < pos.count; i++) {
    const s = 1 - taper * Math.max(0, 1 - (pos.getY(i) - y0) / (y1 - y0)) ** 1.6;
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    pos.setXYZ(i, mx + (pos.getX(i) - mx) * s, pos.getY(i), mz + (pos.getZ(i) - mz) * s);
  }
  k.mesh(toCreasedNormals(walls, Math.PI / 5), material);
  const pad = rim - bevel - 0.001 + taper * Math.min(x1 - x0, z1 - z0) * 0.5;
  const bottom = new THREE.ExtrudeGeometry(roundedRect(new THREE.Shape(), x0 + pad, x1 - pad, -z1 + pad, -z0 - pad, inner), { depth: floor, bevelEnabled: false, curveSegments: 10 });
  bottom.rotateX(-Math.PI / 2).translate(0, y0 + 0.0005, 0);
  k.mesh(bottom, material);
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  k.rod([cx, y0 + floor, cz], [cx, y0 + floor + 0.004, cz], 0.025, k.metal);
}

/** Ellipse-section solid of revolution, baked at size. `profile` is [radius 0..1, height]. */
function oval(k: Kit, profile: [number, number][], rx: number, rz: number, z: number, material: THREE.Material) {
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 72);
  geometry.scale(rx, 1, rz).translate(0, 0, z);
  k.mesh(toCreasedNormals(geometry.toNonIndexed(), Math.PI / 4.5), material);
}

const BLACK_STAINLESS = '#4b4947';

/** A flat ring lying on a horizontal (facing up) or vertical (facing +z) surface. */
function ring(k: Kit, r0: number, r1: number, x: number, y: number, z: number, material: THREE.Material, flat: boolean) {
  const m = k.mesh(new THREE.RingGeometry(r0, r1, 48), material);
  if (flat) m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
}

function range(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('metal', BLACK_STAINLESS);
  const face = d / 2 - 0.065;
  const panelY = h - 0.11;
  k.box(-w / 2, w / 2, 0, 0.04, -d / 2, face - 0.04, k.dark, 0);
  k.box(-w / 2, w / 2, 0.04, h - 0.012, -d / 2, face, mat, 0.003);
  k.box(-w / 2, w / 2, h - 0.012, h - 0.001, -d / 2, d / 2 - 0.03, glassCeramic(), 0.003);
  const print = k.lib.surface('paint', '#77797c');
  const depth = d - 0.09;
  for (const [x, z, r] of [[-0.23, -0.24, 0.1], [0.23, -0.24, 0.13], [-0.23, 0.22, 0.13], [0.23, 0.22, 0.1]] as const) {
    const radius = Math.min(r * (w / 0.76), depth * 0.2);
    for (const f of [1, 0.6]) ring(k, radius * f - 0.0018, radius * f, x * w, h - 0.0006, -0.02 + z * depth, print, true);
  }
  // front control panel with knobs and a display; the knobs reach the front
  k.box(-w / 2, w / 2, panelY, h - 0.001, face, d / 2 - 0.028, mat, 0.004);
  for (const x of [-0.41, -0.29, 0.29, 0.41]) {
    k.rod([x * w, panelY + 0.052, d / 2 - 0.028], [x * w, panelY + 0.052, d / 2], Math.min(0.021, w * 0.032), k.metal);
  }
  k.box(-w * 0.17, w * 0.17, panelY + 0.02, panelY + 0.082, d / 2 - 0.028, d / 2 - 0.026, glassCeramic(), 0);
  const drawer = Math.min(0.17, h * 0.2);
  const door = panelY - 0.008;
  k.box(-w / 2 + 0.004, w / 2 - 0.004, drawer + 0.006, door, face, face + 0.024, mat, 0.005);
  k.box(-w * 0.38, w * 0.38, drawer + 0.07, door - 0.11, face + 0.024, face + 0.027, glassCeramic(), 0.001);
  handle(k, 0, door - 0.05, face + 0.024, d / 2 - 0.006, w * 0.86, false);
  k.box(-w / 2 + 0.004, w / 2 - 0.004, 0.045, drawer, face, face + 0.024, mat, 0.005);
  k.box(-w * 0.4, w * 0.4, drawer - 0.035, drawer - 0.015, face + 0.024, face + 0.0245, k.dark, 0);
}

function microwave(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('metal', BLACK_STAINLESS);
  const face = d / 2 - 0.05;
  k.box(-w / 2, w / 2, 0.012, h, -d / 2, face, mat, 0.003);
  k.box(-w / 2 + 0.02, w / 2 - 0.02, 0, 0.012, -d / 2 + 0.02, face - 0.02, k.dark, 0);
  const split = w * 0.26;
  k.box(-w / 2, split, 0.045, h - 0.004, face, face + 0.02, mat, 0.004);
  k.box(-w * 0.45, split - 0.07, 0.09, h - 0.055, face + 0.02, face + 0.023, glassCeramic(), 0.001);
  handle(k, split - 0.03, h / 2 + 0.02, face + 0.02, d / 2, h * 0.72, true);
  k.box(split + 0.004, w / 2, 0.045, h - 0.004, face, face + 0.02, glassCeramic(), 0.003);
  const keys = k.lib.surface('paint', '#6c6e72');
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      const x = split + 0.02 + (col * (w / 2 - split - 0.055)) / 2;
      const y = 0.08 + row * h * 0.13;
      k.box(x, x + 0.016, y, y + 0.012, face + 0.02, face + 0.0205, keys, 0);
    }
  }
  k.box(-w / 2, w / 2, 0.012, 0.04, face, face + 0.012, k.dark, 0.002);
  for (let i = 0; i < 3; i++) k.box(-w * 0.4, w * 0.4, 0.017 + i * 0.008, 0.02 + i * 0.008, face + 0.012, face + 0.014, mat, 0);
}

/** One front-load machine between y0 and y1, its door reaching the front. */
function machine(k: Kit, y0: number, y1: number, mat: THREE.Material) {
  const { w, d } = k;
  const h = y1 - y0;
  const face = d / 2 - 0.06;
  k.box(-w / 2, w / 2, y0, y1, -d / 2, face, mat, 0.014);
  const strip = y1 - Math.min(0.14, h * 0.17);
  k.box(-w / 2 + 0.005, w / 2 - 0.005, strip, y1 - 0.006, face, face + 0.01, mat, 0.004);
  const mid = (strip + y1) / 2;
  k.box(-w * 0.06, w * 0.24, mid - 0.032, mid + 0.032, face + 0.01, face + 0.012, glassCeramic(), 0.001);
  k.rod([w * 0.35, mid, face + 0.01], [w * 0.35, mid, face + 0.032], Math.min(0.036, h * 0.05), k.metal);
  k.box(-w * 0.45, -w * 0.18, mid - 0.028, mid + 0.028, face + 0.01, face + 0.0115, mat, 0.002); // drawer front
  const r = Math.min(w * 0.36, (strip - y0) * 0.41);
  const cy = y0 + (strip - y0) * 0.5;
  const rim = k.mesh(new THREE.TorusGeometry(r - 0.018, 0.018, 16, 56), k.metal);
  rim.position.set(0, cy, face + 0.022);
  const bezel = k.mesh(new THREE.TorusGeometry(r * 0.76, r * 0.09, 16, 56), blackSatin());
  bezel.position.set(0, cy, face + 0.03);
  // domed dark glass
  const dome = new THREE.SphereGeometry(1, 40, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.rotateX(Math.PI / 2).scale(r * 0.72, r * 0.72, d / 2 - face).translate(0, cy, face);
  k.mesh(dome, glassCeramic());
}

function stackedLaundry(k: Kit) {
  const mat = k.body('ceramic', '#f2f2f0');
  machine(k, 0, k.h / 2 - 0.004, mat);
  machine(k, k.h / 2 + 0.004, k.h, mat);
  k.box(-k.w / 2 + 0.01, k.w / 2 - 0.01, k.h / 2 - 0.004, k.h / 2 + 0.004, -k.d / 2, k.d / 2 - 0.08, k.dark, 0);
}

function frenchDoorFridge(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('metal', '#c3c6c8');
  const face = d / 2 - 0.08;
  const front = d / 2 - 0.045;
  k.box(-w / 2, w / 2, 0.03, h, -d / 2, face, mat, 0.006);
  k.box(-w / 2 + 0.02, w / 2 - 0.02, 0, 0.03, -d / 2, face - 0.03, k.dark, 0);
  const split = h * 0.35;
  k.box(-w / 2 + 0.006, w / 2 - 0.006, 0.05, h - 0.006, face, face + 0.004, k.dark, 0); // gasket
  k.box(-w / 2, w / 2, 0.045, split - 0.004, face + 0.004, front, mat, 0.01);
  handle(k, 0, split - 0.07, front, d / 2, w * 0.82, false);
  for (const s of [-1, 1]) {
    k.box(s < 0 ? -w / 2 : 0.003, s < 0 ? -0.003 : w / 2, split + 0.004, h - 0.004, face + 0.004, front, mat, 0.01);
    const length = (h - split) * 0.62;
    handle(k, s * 0.045, split + 0.09 + length / 2, front, d / 2, length, true);
  }
}

function litMirror(k: Kit) {
  const { w, h, d } = k;
  const edge = Math.min(0.012, w * 0.05);
  const band = Math.min(0.03, w * 0.08, h * 0.08);
  const face = d / 2 - 0.006;
  k.box(-w / 2 + 0.03, w / 2 - 0.03, 0.03, h - 0.03, -d / 2, face - 0.004, k.body('metal', '#b9bbbd'), 0.002);
  k.box(-w / 2, w / 2, 0, h, face - 0.004, d / 2 - 0.001, mirror(), 0);
  const lit = (mirrorGlow ??= glow('#f4f4f4', '#ffd9b8', 1.5));
  const [x, y0, y1] = [w / 2 - edge, edge, h - edge];
  for (const [a, b, c, e] of [[-x, x, y0, y0 + band], [-x, x, y1 - band, y1], [-x, -x + band, y0 + band, y1 - band], [x - band, x, y0 + band, y1 - band]] as const) {
    k.box(a, b, c, e, d / 2 - 0.001, d / 2, lit, 0).castShadow = false;
  }
}

function medicineCabinet(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('metal', '#d4d6d8');
  k.box(-w / 2, w / 2, 0, h, -d / 2, d / 2 - 0.02, mat, 0.002);
  k.box(-w / 2 + 0.004, w / 2 - 0.004, 0.004, h - 0.004, d / 2 - 0.02, d / 2 - 0.016, k.dark, 0);
  k.box(-w / 2, w / 2, 0, h, d / 2 - 0.016, d / 2 - 0.002, mat, 0.002);
  k.box(-w / 2 + 0.006, w / 2 - 0.006, 0.006, h - 0.006, d / 2 - 0.002, d / 2, mirror(), 0);
}

function rollerShade(k: Kit) {
  const { w, h, d } = k;
  const cassette = Math.min(0.085, h * 0.5);
  const fabric = k.body('paint', '#77787a');
  k.box(-w / 2, w / 2, h - cassette, h, -d / 2, d / 2, k.body('metal', '#8a8c8f'), Math.min(0.015, d / 4));
  if (h - cassette > 0.02) {
    k.box(-w / 2 + 0.015, w / 2 - 0.015, 0.02, h - cassette, -0.001, 0.001, fabric, 0);
    k.box(-w / 2 + 0.012, w / 2 - 0.012, 0, 0.022, -0.009, 0.009, k.body('metal', '#8a8c8f'), 0.004);
  } else k.box(-w / 2, w / 2, 0, h - cassette, -0.001, 0.001, fabric, 0);
}

function airGrille(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('paint', '#e9e9e6');
  const shade = k.lib.surface('paint', '#3c3d3f');
  const flat = h < w && h < d;
  // `v` is the second in-plane axis: z when lying under a ceiling, y when on a wall
  const [v0, v1] = flat ? [-d / 2, d / 2] : [0, h];
  const t = flat ? h : d;
  const slab = (x0: number, x1: number, a: number, b: number, depth0: number, depth1: number, material: THREE.Material) =>
    // depth is measured from the mounting surface towards the room
    flat ? k.box(x0, x1, h - depth1, h - depth0, a, b, material, 0.001) : k.box(x0, x1, a, b, -d / 2 + depth0, -d / 2 + depth1, material, 0.001);
  const rim = Math.min(0.025, w * 0.1, (v1 - v0) * 0.15);
  slab(-w / 2 + rim, w / 2 - rim, v0 + rim, v1 - rim, 0, t * 0.2, shade);
  slab(-w / 2, w / 2, v0, v0 + rim, 0, t, mat);
  slab(-w / 2, w / 2, v1 - rim, v1, 0, t, mat);
  slab(-w / 2, -w / 2 + rim, v0 + rim, v1 - rim, 0, t, mat);
  slab(w / 2 - rim, w / 2, v0 + rim, v1 - rim, 0, t, mat);
  const span = v1 - v0 - 2 * rim;
  const slots = Math.max(2, Math.round(span / 0.022));
  for (let i = 1; i < slots; i++) {
    const c = v0 + rim + (i * span) / slots;
    slab(-w / 2 + rim, w / 2 - rim, c - (span / slots) * 0.22, c + (span / slots) * 0.22, t * 0.45, t * 0.8, mat);
  }
}

function lightStrip(k: Kit) {
  const { w, h, d } = k;
  k.box(-w / 2, w / 2, h * 0.4, h, -d / 2, d / 2, k.body('metal', '#d0d2d4'), 0.001);
  const lit = (stripGlow ??= glow('#fff1dc', '#ffb46b', 6));
  k.box(-w / 2 + 0.004, w / 2 - 0.004, 0, h * 0.4, -d / 2 + 0.003, d / 2 - 0.003, lit, 0).castShadow = false;
}

function wireShelf(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('paint', '#f4f4f2');
  const wire = 0.0025;
  const stick = (a: [number, number, number], b: [number, number, number], radius: number) => {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const m = k.mesh(new THREE.CylinderGeometry(radius, radius, from.distanceTo(to), 8), mat);
    m.position.addVectors(from, to).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
  };
  const y = h - wire;
  const lip = Math.max(y - 0.03, h * 0.5);
  const count = Math.max(2, Math.round(w / 0.028));
  for (let i = 0; i <= count; i++) {
    const x = -w / 2 + wire + (i * (w - 2 * wire)) / count;
    stick([x, y, -d / 2], [x, y, d / 2 - wire], wire);
    stick([x, y, d / 2 - wire], [x, lip, d / 2 - wire], wire);
  }
  for (const z of [-d / 2 + 0.005, 0, d / 2 - 0.005]) k.box(-w / 2, w / 2, y - 0.008, y - 0.002, z - 0.003, z + 0.003, mat, 0.001);
  k.box(-w / 2, w / 2, lip - 0.004, lip + 0.004, d / 2 - 0.006, d / 2, mat, 0.001);
  // hanging rod under the front, and a diagonal brace near each end
  const rod = Math.min(0.012, h * 0.08);
  const ry = Math.max(lip - 0.04, rod);
  stick([-w / 2, ry, d / 2 - 0.035], [w / 2, ry, d / 2 - 0.035], rod);
  for (const x of [-w / 2 + 0.06, w / 2 - 0.06]) {
    stick([x, y - 0.008, d / 2 - 0.035], [x, ry, d / 2 - 0.035], 0.004);
    stick([x, ry, d / 2 - 0.035], [x, 0.02, -d / 2 + 0.008], 0.005);
    k.box(x - 0.008, x + 0.008, 0, 0.07, -d / 2, -d / 2 + 0.006, mat, 0.001);
  }
}

function curtainRod(k: Kit) {
  const { w, h, d } = k;
  const mat = k.fixture.color || k.fixture.material ? k.body('metal', '#141415') : blackSatin();
  const r = Math.min(0.0127, h * 0.4, d * 0.2);
  const flange = Math.min(h / 2, d / 2);
  const z0 = -d / 2 + flange;
  const apex = d / 2 - r;
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-w / 2 + 0.006, h / 2, z0),
    new THREE.Vector3(0, h / 2, 2 * apex - z0),
    new THREE.Vector3(w / 2 - 0.006, h / 2, z0),
  );
  k.mesh(new THREE.TubeGeometry(curve, 64, r, 20), mat);
  for (const s of [-1, 1]) k.rod([s * (w / 2), h / 2, z0], [s * (w / 2 - 0.012), h / 2, z0], flange, mat);
}

/** Wall-hung look: dark flat drawers, white quartz top with a backsplash lip, undermount oval basin, square tap. */
function vanity(k: Kit) {
  const { w, h, d } = k;
  const base = k.body('paint', '#211e1f');
  const mat = k.fixture.gloss ? lacquer(base) : base;
  const quartz = k.lib.surface('ceramic', '#f1f0ec');
  const top = h - Math.min(0.17, h * 0.2); // counter surface; the tap stands above it
  const slab = 0.035;
  const under = top - slab;
  const toe = Math.min(0.15, h * 0.16);
  const bar = k.fixture.handles === 'bar';
  const face = bar ? d / 2 - 0.045 : d / 2 - 0.038;
  const rx = Math.min(0.22, w * 0.3);
  const rz = Math.min(0.165, d * 0.32);
  const cz = 0.02;
  const bowl = Math.min(0.14, (under - toe) * 0.4);
  k.box(-w / 2 + 0.02, w / 2 - 0.02, 0, toe, -d / 2, face - 0.07, k.dark, 0);
  // carcass stops under the bowl; sides and fronts carry on up to the counter
  k.box(-w / 2, w / 2, toe, under - bowl - 0.01, -d / 2, face, mat, 0.002);
  for (const s of [-1, 1]) k.box(s < 0 ? -w / 2 : w / 2 - 0.018, s < 0 ? -w / 2 + 0.018 : w / 2, under - bowl - 0.01, under, -d / 2, face, mat, 0.001);
  k.box(-w / 2, w / 2, toe, under, face, face + 0.001, k.dark, 0);
  const cols = w > 1.1 ? 2 : 1;
  const split = toe + (under - toe) * 0.5;
  for (let i = 0; i < cols; i++) {
    const a = -w / 2 + (i * w) / cols + GAP / 2;
    const b = a + w / cols - GAP;
    for (const [y0, y1] of [[toe, split - GAP / 2], [split + GAP / 2, under - GAP]] as const) {
      panel(k, a, b, y0, y1, face, d / 2 - 0.004, mat, { x: (a + b) / 2, y: y1 - 0.07, length: Math.min(0.4, (b - a) * 0.55), vertical: false });
    }
  }
  const outline = roundedRect(new THREE.Shape(), -w / 2 + 0.002, w / 2 - 0.002, -d / 2 + 0.002, d / 2 - 0.002, 0.002);
  const hole = new THREE.Path();
  hole.absellipse(0, -cz, rx, rz, 0, Math.PI * 2, true, 0);
  outline.holes.push(hole);
  const counter = new THREE.ExtrudeGeometry(outline, { depth: slab - 0.004, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1, curveSegments: 48 });
  counter.rotateX(-Math.PI / 2).translate(0, under + 0.002, 0);
  k.mesh(toCreasedNormals(counter, Math.PI / 5), quartz);
  // bowl, profiled from the rim down so that it faces inwards
  const profile: [number, number][] = [[1.04, under], [0.99, under - bowl * 0.25], [0.9, under - bowl * 0.6], [0.7, under - bowl * 0.86], [0.4, under - bowl * 0.97], [0, under - bowl]];
  oval(k, profile, rx, rz, cz, k.lib.surface('ceramic', '#f7f7f5'));
  k.rod([0, under - bowl, cz], [0, under - bowl + 0.004, cz], 0.022, k.metal);
  k.box(-w / 2, w / 2, top, top + Math.min(0.1, h - top), -d / 2, -d / 2 + 0.02, quartz, 0.003);
  const black = blackSatin();
  const tz = Math.max(-d / 2 + 0.045, cz - rz - 0.05);
  const rise = h - top;
  k.box(-0.022, 0.022, top, top + rise * 0.86, tz - 0.022, tz + 0.022, black, 0.003);
  k.box(-0.022, 0.022, top + rise * 0.62, top + rise * 0.8, tz + 0.022, tz + 0.13, black, 0.003);
  k.box(-0.02, 0.02, top + rise * 0.88, h, tz - 0.022, tz + 0.05, black, 0.003);
}

/** Tub set in an alcove: flat apron front, wide deck and a sloped rounded interior. */
function alcoveTub(k: Kit) {
  const { w, h, d } = k;
  const mat = k.body('ceramic', '#f7f7f5');
  const rim = Math.min(0.07, d * 0.1);
  const lip = 0.035;
  const [x0, x1, z0, z1] = [-w / 2 + rim, w / 2 - rim, -d / 2 + rim * 0.8, d / 2 - rim * 1.15];
  const floor = Math.min(0.09, h * 0.2);
  const radius = Math.min(0.14, (z1 - z0) / 2.5);
  const outline = roundedRect(new THREE.Shape(), -w / 2 + 0.006, w / 2 - 0.006, -d / 2 + 0.006, d / 2 - 0.006, 0.006);
  outline.holes.push(roundedRect(new THREE.Path(), x0, x1, -z1, -z0, radius));
  const deck = new THREE.ExtrudeGeometry(outline, { depth: lip - 0.012, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 3, curveSegments: 12 });
  deck.rotateX(-Math.PI / 2).translate(0, h - lip + 0.006, 0);
  k.mesh(toCreasedNormals(deck, Math.PI / 4), mat);
  k.box(-w / 2, w / 2, 0, h - lip + 0.004, d / 2 - 0.03, d / 2 - 0.006, mat, 0.008); // apron
  k.box(-w / 2, w / 2, 0, h - lip + 0.004, d / 2 - 0.012, d / 2, mat, 0.004);
  k.box(-w / 2, w / 2, 0, h - lip + 0.004, -d / 2, -d / 2 + 0.02, mat, 0.004);
  for (const s of [-1, 1]) k.box(s < 0 ? -w / 2 : w / 2 - 0.02, s < 0 ? -w / 2 + 0.02 : w / 2, 0, h - lip + 0.004, -d / 2 + 0.02, d / 2 - 0.03, mat, 0.004);
  // interior: rounded rectangles lofted down to the floor, with a sloping backrest at -x
  const loop = (t: number): THREE.Vector3[] => {
    const ease = t * t * t;
    const slope = t * (x1 - x0);
    const ax = x0 + slope * 0.13 + ease * 0.07;
    const bx = x1 - slope * 0.035 - ease * 0.07;
    const az = z0 + t * 0.03 + ease * 0.05;
    const bz = z1 - t * 0.03 - ease * 0.05;
    const y = h - lip + 0.006 - (h - lip + 0.006 - floor) * Math.sin((t * Math.PI) / 2);
    return roundedRect(new THREE.Shape(), ax, bx, az, bz, radius).getSpacedPoints(96).map((p) => new THREE.Vector3(p.x, y, p.y));
  };
  const rings = Array.from({ length: 13 }, (_, i) => loop(i / 12));
  const points: number[] = [];
  const index: number[] = [];
  const size = rings[0]!.length;
  for (const r of rings) for (const p of r) points.push(p.x, p.y, p.z);
  const last = points.length / 3;
  const bottom = rings[rings.length - 1]!.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(size);
  points.push(bottom.x, bottom.y, bottom.z);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < size - 1; j++) {
      const a = i * size + j;
      index.push(a, a + size, a + size + 1, a, a + size + 1, a + 1);
    }
  }
  for (let j = 0; j < size - 1; j++) index.push((rings.length - 1) * size + j + 1, (rings.length - 1) * size + j, last);
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  shell.setIndex(index);
  shell.computeVertexNormals();
  k.mesh(shell.toNonIndexed(), mat);
  k.rod([x1 - 0.24, floor, (z0 + z1) / 2], [x1 - 0.24, floor + 0.004, (z0 + z1) / 2], 0.025, k.metal);
}

const builders: Record<Fixture['type'], (k: Kit) => void> = {
  range,
  microwave,
  'stacked-laundry': stackedLaundry,
  'lit-mirror': litMirror,
  'medicine-cabinet': medicineCabinet,
  'roller-shade': rollerShade,
  'air-grille': airGrille,
  'light-strip': lightStrip,
  'wire-shelf': wireShelf,
  'curtain-rod': curtainRod,
  vanity,
  'base-cabinet': (k) => cabinet(k, 'base-cabinet'),
  island: (k) => cabinet(k, 'island'),
  'wall-cabinet': (k) => cabinet(k, 'wall-cabinet'),
  'tall-cabinet': (k) => cabinet(k, 'tall-cabinet'),

  fridge: (k) => {
    const { w, h, d } = k;
    if (w > 0.75) return frenchDoorFridge(k);
    const mat = k.body('metal', '#c3c6c8');
    const face = d / 2 - 0.07;
    k.box(-w / 2, w / 2, 0, h, -d / 2, face, mat, 0.008);
    const split = h * 0.36;
    for (const [y0, y1, hy] of [[0.04, split - GAP / 2, split - 0.2], [split + GAP / 2, h, split + 0.35]] as const) {
      k.box(-w / 2 + 0.004, w / 2 - 0.004, y0 + 0.004, y1 - 0.004, face, face + 0.004, k.dark, 0); // gasket
      k.box(-w / 2, w / 2, y0, y1, face + 0.004, d / 2 - 0.035, mat, 0.012);
      handle(k, -w / 2 + 0.05, Math.max(y0 + 0.15, Math.min(hy, y1 - 0.15)), d / 2 - 0.035, d / 2, Math.min(0.4, (y1 - y0) * 0.6), true);
    }
  },

  oven: (k) => {
    const { w, h, d } = k;
    const mat = k.body('metal', '#b6b9bb');
    const face = d / 2 - 0.05;
    k.box(-w / 2, w / 2, 0, h, -d / 2, face, mat, 0.003);
    k.box(-w / 2 + 0.01, w / 2 - 0.01, h * 0.8, h - 0.01, face, face + 0.012, k.dark, 0.002);
    k.box(-w / 2 + 0.01, w / 2 - 0.01, 0.02, h * 0.78, face, face + 0.022, k.dark, 0.006);
    handle(k, 0, h * 0.72, face + 0.022, d / 2, w * 0.75, false);
  },

  dishwasher: (k) => {
    const { w, h, d } = k;
    const mat = k.body('metal', '#c3c6c8');
    const face = d / 2 - 0.05;
    const toe = Math.min(0.1, h * 0.15);
    k.box(-w / 2, w / 2, 0, toe, -d / 2, face - 0.05, k.dark, 0);
    k.box(-w / 2, w / 2, toe, h, -d / 2, face, mat, 0.003);
    // door with a pocket handle: a recess below the top lip
    const pocket = h - Math.min(0.085, h * 0.11);
    k.box(-w / 2 + GAP / 2, w / 2 - GAP / 2, toe + GAP, pocket, face, d / 2, mat, 0.004);
    k.box(-w / 2 + GAP / 2, w / 2 - GAP / 2, pocket, h - 0.028, face, face + 0.004, k.dark, 0);
    k.box(-w / 2 + GAP / 2, w / 2 - GAP / 2, h - 0.028, h - GAP, face, d / 2, mat, 0.004);
  },

  washer: (k) => {
    const { w, h, d } = k;
    const mat = k.body('ceramic', '#f2f2f0');
    const face = d / 2 - 0.05;
    k.box(-w / 2, w / 2, 0, h, -d / 2, face, mat, 0.012);
    const r = Math.min(w, h) * 0.3;
    const ring = k.mesh(new THREE.TorusGeometry(r, 0.025, 16, 48), k.metal);
    ring.position.set(0, h * 0.44, d / 2 - 0.025);
    glassMesh(k.rod([0, h * 0.44, face], [0, h * 0.44, face + 0.02], r, k.lib.surface('glass')));
    k.box(-w / 2 + 0.02, w / 2 - 0.02, h - 0.13, h - 0.02, face, face + 0.008, k.metal, 0.002);
    k.rod([w * 0.25, h - 0.075, face], [w * 0.25, h - 0.075, face + 0.035], 0.03, k.dark);
  },

  cooktop: (k) => {
    const { w, h, d } = k;
    k.box(-w / 2, w / 2, 0, h - 0.001, -d / 2, d / 2, glassCeramic(), 0.004);
    const print = k.lib.surface('paint', '#8d8f92');
    [-1, 1].forEach((sx, i) => [-1, 1].forEach((sz, j) => {
      // two sizes of zone, each printed as a double ring
      const r = Math.min(w, d) * ((i + j) % 2 ? 0.15 : 0.19);
      for (const [r0, r1] of [[r - 0.0025, r], [r * 0.55, r * 0.55 + 0.0012]]) {
        const ring = k.mesh(new THREE.RingGeometry(r0, r1, 64), print);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set((sx * w) / 4, h - 0.0003, (sz * d) / 4);
      }
    }));
  },

  // Low-profile basin: the sink rests on the counter (its elevation), so everything is within `size`.
  sink: (k) => {
    const { w, h, d } = k;
    const depth = Math.min(0.012, h * 0.4); // nearly flush, like an undermount rim
    const deck = -d / 2 + Math.min(0.08, d * 0.2);
    const mat = k.body('metal', '#c9ccce');
    k.box(-w / 2, w / 2, 0, depth, -d / 2, deck, mat, 0.003);
    basin(k, -w / 2, w / 2, 0, depth, deck, d / 2, 0.014, 0.004, 0.07, mat);
    tap(k, 0, -d / 2 + 0.03, depth, h, Math.min(0.2, d * 0.5), /black/i.test(k.fixture.name ?? '') ? blackSatin() : k.metal);
  },

  toilet: (k) => {
    const { w, h, d } = k;
    const mat = k.body('ceramic', '#f7f7f5');
    const rim = Math.min(0.4, h * 0.55);
    const tank = -d / 2 + Math.min(0.19, d * 0.3);
    k.box(-w / 2, w / 2, rim - 0.02, h - 0.035, -d / 2, tank, mat, 0.025);
    k.box(-w / 2, w / 2, h - 0.035, h - 0.006, -d / 2, tank + 0.004, mat, 0.012);
    k.rod([0, h - 0.006, (-d / 2 + tank) / 2], [0, h, (-d / 2 + tank) / 2], 0.025, k.metal);
    const z0 = tank - 0.03;
    const rz = (d / 2 - z0) / 2;
    const rx = w / 2 - 0.005;
    const z = z0 + rz;
    oval(k, [[0, 0], [0.58, 0], [0.62, 0.008], [0.59, 0.035], [0.54, rim * 0.22], [0.56, rim * 0.45], [0.68, rim * 0.64], [0.86, rim * 0.8], [0.96, rim * 0.91], [1, rim - 0.008], [0.97, rim], [0.76, rim], [0.71, rim - 0.01], [0.66, rim * 0.85], [0.5, rim * 0.72], [0.3, rim * 0.65], [0, rim * 0.62]], rx, rz, z, mat);
    oval(k, [[0.72, rim], [0.97, rim], [1, rim + 0.006], [1, rim + 0.017], [0.98, rim + 0.024], [0.93, rim + 0.028], [0.79, rim + 0.028], [0.74, rim + 0.024], [0.72, rim + 0.015], [0.72, rim]], rx, rz, z, mat);
    k.box(-w * 0.3, w * 0.3, 0, rim - 0.02, -d / 2 + 0.02, z0 + 0.06, mat, 0.04);
  },

  bathtub: (k) => {
    const { w, h, d } = k;
    if (w <= 1.55 || /alcove/i.test(k.fixture.name ?? '')) return alcoveTub(k);
    basin(k, -w / 2, w / 2, 0, h, -d / 2, d / 2, 0.048, Math.min(0.12, h * 0.25), Math.min(0.3, d / 2.3), k.body('ceramic', '#f7f7f5'), 0.09);
  },

  shower: (k) => {
    const { w, h, d } = k;
    const tray = Math.min(0.08, h * 0.1);
    const mat = k.body('ceramic', '#f2f2f0');
    basin(k, -w / 2, w / 2, 0, tray, -d / 2, d / 2, 0.04, tray * 0.5, 0.03, mat);
    const glass = k.lib.surface('glass');
    const post = 0.025;
    // Glass on the front and the right-hand side.
    for (const [x0, x1, z0, z1] of [[w / 2 - post, w / 2, d / 2 - post, d / 2], [-w / 2, -w / 2 + post, d / 2 - post, d / 2], [w / 2 - post, w / 2, -d / 2, -d / 2 + post]] as const) {
      k.box(x0, x1, tray, h, z0, z1, k.metal, 0.003);
    }
    k.box(-w / 2 + post, w / 2 - post, h - post, h, d / 2 - post, d / 2, k.metal, 0.003);
    k.box(w / 2 - post, w / 2, h - post, h, -d / 2 + post, d / 2 - post, k.metal, 0.003);
    glassMesh(k.box(-w / 2 + post, w / 2 - post, tray, h - post, d / 2 - 0.016, d / 2 - 0.008, glass, 0));
    glassMesh(k.box(w / 2 - 0.016, w / 2 - 0.008, tray, h - post, -d / 2 + post, d / 2 - post, glass, 0));
    const headY = h - 0.1;
    k.rod([0, h * 0.45, -d / 2 + 0.02], [0, headY, -d / 2 + 0.02], 0.012, k.metal);
    k.rod([0, headY, -d / 2 + 0.02], [0, headY, -d / 2 + 0.3], 0.012, k.metal);
    k.rod([0, headY - 0.03, -d / 2 + 0.3], [0, headY, -d / 2 + 0.3], Math.min(0.11, w * 0.15), k.metal);
    k.box(-0.08, 0.08, h * 0.45 - 0.03, h * 0.45 + 0.03, -d / 2, -d / 2 + 0.05, k.metal, 0.008);
  },

  closet: (k) => {
    const { w, h, d } = k;
    const mat = k.body('paint', '#efede7');
    const face = d / 2 - 0.07;
    k.box(-w / 2, w / 2, 0, h, -d / 2, face, mat, 0.002);
    k.box(-w / 2, w / 2, h - 0.04, h, face, d / 2, mat, 0.002);
    k.box(-w / 2, w / 2, 0, 0.015, face, d / 2, k.metal, 0.002);
    for (const s of [-1, 1]) k.box(s < 0 ? -w / 2 : w / 2 - 0.02, s < 0 ? -w / 2 + 0.02 : w / 2, 0.015, h - 0.04, face, d / 2, mat, 0.002);
    const inner = w - 0.04;
    const door = inner / 2 + 0.02;
    for (const [x0, z, grip] of [[-w / 2 + 0.02, d / 2 - 0.05, 0.05], [w / 2 - 0.02 - door, d / 2 - 0.022, door - 0.05]] as const) {
      k.box(x0, x0 + door, 0.018, h - 0.043, z, z + 0.022, mat, 0.003);
      k.box(x0 + grip - 0.008, x0 + grip + 0.008, h * 0.42, h * 0.55, z + 0.022, z + 0.022 + 0.0015, k.metal, 0);
    }
  },

  radiator: (k) => {
    const { w, h, d } = k;
    const mat = k.body('metal', '#eeeeea');
    const fins = Math.max(2, Math.floor(w / 0.06));
    const fin = Math.min(0.045, (w / fins) * 0.75);
    for (let i = 0; i < fins; i++) {
      const x = -w / 2 + (i * (w - fin)) / (fins - 1);
      k.box(x, x + fin, 0, h, -d / 2, d / 2, mat, Math.min(0.015, d / 3));
    }
    for (const y of [h * 0.12, h * 0.88]) k.rod([-w / 2 + fin / 2, y, 0], [w / 2 - fin / 2, y, 0], Math.min(0.018, d / 3), mat);
  },

  box: (k) => {
    const { w, h, d } = k;
    const mat = k.body('paint', '#dcd9d2');
    k.box(-w / 2, w / 2, 0, h, -d / 2, d / 2, k.fixture.gloss ? lacquer(mat) : mat, 0.002);
  },
};

export function buildFixture(fixture: Fixture, library: MaterialLibrary): THREE.Group {
  const [w, h, d] = fixture.size;
  const group = new THREE.Group();
  group.name = fixture.name ?? fixture.id;
  group.userData = { kind: 'fixture', fixtureId: fixture.id };
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const m = shadowed(new THREE.Mesh(metricUVs(geometry), material));
    group.add(m);
    return m;
  };
  const kit: Kit = {
    group,
    fixture,
    w,
    h,
    d,
    lib: library,
    body: (kind, color) => library.surface(fixture.material ?? kind, fixture.color ?? (fixture.material ? undefined : color)),
    metal: library.surface('metal', '#c3c6c9'),
    dark: library.surface('ceramic', '#17181a'),
    box: (x0, x1, y0, y1, z0, z1, material, radius) => {
      const m = boxMesh(x1 - x0, y1 - y0, z1 - z0, material, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, radius);
      group.add(m);
      return m;
    },
    mesh,
    rod: (a, b, radius, material) => {
      const from = new THREE.Vector3(...a);
      const to = new THREE.Vector3(...b);
      const m = mesh(new THREE.CylinderGeometry(radius, radius, from.distanceTo(to), 32), material);
      m.position.addVectors(from, to).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
      return m;
    },
  };
  builders[fixture.type](kit);
  for (const child of group.children as THREE.Mesh[]) child.geometry = clean(child.geometry);
  group.position.set(fixture.position[0], fixture.elevation, fixture.position[1]);
  group.rotation.y = -THREE.MathUtils.degToRad(fixture.rotation);
  return group;
}
