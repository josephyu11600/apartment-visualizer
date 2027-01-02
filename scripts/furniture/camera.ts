/**
 * Works out where photos were taken from, given points on them whose real positions are known. Sizes that are NOT known can be
 * given a name instead of a number; with enough points, and best with two or more pictures, they are worked out as well.
 */
import * as THREE from 'three';

/** Metres, or the name of an unknown, with a minus sign for its mirror image: 'armTop', '-armX'. */
export type Coordinate = number | string;
export interface Mark { pixel: [number, number]; world: [Coordinate, Coordinate, Coordinate] }
/** A first guess for each unknown, in metres, and how far off it may well be. */
export type Unknowns = Record<string, [guess: number, spread: number]>;
export interface Shot { marks: Mark[]; width: number; height: number }
export interface CameraFit {
  camera: THREE.PerspectiveCamera;
  /** Where each point lands, in photo pixels, and how far that is from its mark. */
  projected: [number, number][];
  errors: number[];
  /** Typical miss as a percentage of the photo's larger side. */
  miss: number;
  fov: number;
  distance: number;
}

/** Parameters: target x, y, z; azimuth; elevation; log distance; log vertical half-angle tangent; lens shift x, y. */
type Params = number[];

function cameraFrom(p: Params, aspect: number): THREE.PerspectiveCamera {
  const tan = Math.exp(p[6]!), distance = Math.exp(p[5]!);
  const camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(tan)), aspect, 0.02, 100);
  const [az, el] = [p[3]!, p[4]!];
  camera.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(distance).add(new THREE.Vector3(p[0], p[1], p[2]));
  camera.lookAt(p[0]!, p[1]!, p[2]!);
  camera.updateMatrixWorld();
  // Product shots are often taken with a shifted lens, or cropped off centre.
  camera.projectionMatrix.elements[8] = p[7]!;
  camera.projectionMatrix.elements[9] = p[8]!;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return camera;
}

/** Solves a small dense system by elimination. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length, m = a.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let best = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[best]![i]!)) best = r;
    [m[i], m[best]] = [m[best]!, m[i]!];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = m[r]![i]! / (m[i]![i]! || 1e-12);
      for (let c = i; c <= n; c++) m[r]![c]! -= f * m[i]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / (row[i]! || 1e-12));
}

/** Damped least squares from one starting point. */
function descend(from: Params, residual: (p: Params) => number[], steps: number): { p: Params; cost: number } {
  const cost = (r: number[]) => r.reduce((s, q) => s + q * q, 0);
  let p = from, r = residual(p), now = cost(r), damp = 1;
  for (let step = 0; step < steps; step++) {
    const J = p.map((q, i) => { const e = 1e-5, near = [...p]; near[i] = q + e; return residual(near).map((x, j) => (x - r[j]!) / e); });
    const JJ = J.map((a, i) => J.map((b, j) => a.reduce((s, x, n) => s + x * b[n]!, 0) * (i === j ? 1 + damp : 1)));
    const move = solve(JJ, J.map((a) => -a.reduce((s, x, n) => s + x * r[n]!, 0)));
    const next = p.map((q, i) => q + move[i]!), nextR = residual(next), nextCost = cost(nextR);
    if (nextCost < now) {
      const gain = now - nextCost;
      p = next; r = nextR; now = nextCost; damp = Math.max(1e-7, damp / 4);
      if (gain < 1e-7) break;
    } else if ((damp *= 5) > 1e9) break;
  }
  return { p, cost: now };
}

const CAMERA = 9;

/** Vertical edges are taken to be upright in the photos: no roll. */
export function solveCameras(shots: Shot[], unknowns: Unknowns = {}): { fits: CameraFit[]; sizes: Record<string, number> } {
  const names = Object.keys(unknowns);
  const coordinate = (c: Coordinate, u: Params) => {
    if (typeof c === 'number') return c;
    const at = names.indexOf(c.replace(/^-/, ''));
    if (at < 0) throw new Error(`"${c}" is not listed under unknowns.`);
    return c.startsWith('-') ? -u[at]! : u[at]!;
  };
  const guesses = names.map((n) => unknowns[n]![0]);
  const v = new THREE.Vector3();
  const project = (shot: Shot, p: Params, u: Params) => {
    const camera = cameraFrom(p, shot.width / shot.height);
    return shot.marks.map((m): [number, number] => {
      v.set(coordinate(m.world[0], u), coordinate(m.world[1], u), coordinate(m.world[2], u)).project(camera);
      return [((v.x + 1) / 2) * shot.width, ((1 - v.y) / 2) * shot.height];
    });
  };
  const miss = (shot: Shot, p: Params, u: Params) => {
    const scale = Math.max(shot.width, shot.height) * 0.004;
    return project(shot, p, u).flatMap(([x, y], i) => [(x - shot.marks[i]!.pixel[0]) / scale, (y - shot.marks[i]!.pixel[1]) / scale]);
  };
  const starts = shots.map((shot, n) => {
    if (shot.marks.length < 4) throw new Error(`Mark at least four points on photo ${n + 1}.`);
    const box = new THREE.Box3().setFromPoints(shot.marks.map((m) => new THREE.Vector3(...m.world.map((c) => coordinate(c, guesses)) as [number, number, number])));
    const c = box.getCenter(new THREE.Vector3()), reach = box.getSize(new THREE.Vector3()).length() || 1;
    // Gentle preferences, so that few points still give a believable camera: it looks at the piece, through a normal
    // lens. Shop photos often keep upright lines parallel by shifting the lens up or down, a lot.
    const prior: [number, number][] = [[c.x, 0.5 * reach], [c.y, 0.5 * reach], [c.z, 0.5 * reach], [0, 1e3], [0, 1e3], [Math.log(reach * 2.6), 0.8], [Math.log(Math.tan(0.25)), 0.5], [0, 0.15], [0, 1.5]];
    const held = (p: Params) => p.map((q, i) => (q - prior[i]![0]) / prior[i]![1]);
    let best: { p: Params; cost: number } | null = null;
    for (const el of [0.1, 0.5]) for (let k = 0; k < 8; k++) {
      const found = descend([c.x, c.y, c.z, (k * Math.PI) / 4, el, Math.log(reach * 2.6), Math.log(Math.tan(0.25)), 0, 0], (p) => [...miss(shot, p, guesses), ...held(p)], 80);
      if (!best || found.cost < best.cost) best = found;
    }
    return { p: best!.p, held };
  });
  // Now everything together: each picture has its own camera, and all share the unknown sizes.
  const split = (all: Params) => ({ cameras: shots.map((_, i) => all.slice(i * CAMERA, (i + 1) * CAMERA)), u: all.slice(shots.length * CAMERA) });
  const { p: all } = descend([...starts.flatMap((s) => s.p), ...guesses], (q) => {
    const { cameras, u } = split(q);
    return [...shots.flatMap((shot, i) => [...miss(shot, cameras[i]!, u), ...starts[i]!.held(cameras[i]!)]), ...u.map((x, i) => (x - guesses[i]!) / unknowns[names[i]!]![1])];
  }, 200);
  const { cameras, u } = split(all);
  const fits = shots.map((shot, i): CameraFit => {
    const p = cameras[i]!, projected = project(shot, p, u);
    const errors = projected.map(([x, y], n) => Math.hypot(x - shot.marks[n]!.pixel[0], y - shot.marks[n]!.pixel[1]));
    return {
      camera: cameraFrom(p, shot.width / shot.height), projected, errors,
      miss: (Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length) / Math.max(shot.width, shot.height)) * 100,
      fov: THREE.MathUtils.radToDeg(2 * Math.atan(Math.exp(p[6]!))), distance: Math.exp(p[5]!),
    };
  });
  return { fits, sizes: Object.fromEntries(names.map((n, i) => [n, u[i]!])) };
}

/** Where the pixels of a photo lie on a flat face of the piece, such as the outside of an arm at x = 0.34. */
export function trace(fit: CameraFit, shot: { width: number; height: number }, axis: 'x' | 'y' | 'z', at: number, pixels: [number, number][]): [number, number, number][] {
  const n = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0), plane = new THREE.Plane(n, -at);
  return pixels.map(([x, y]) => {
    const near = new THREE.Vector3((x / shot.width) * 2 - 1, 1 - (y / shot.height) * 2, -1).unproject(fit.camera);
    const far = new THREE.Vector3((x / shot.width) * 2 - 1, 1 - (y / shot.height) * 2, 0.5).unproject(fit.camera);
    const hit = new THREE.Ray(near, far.sub(near).normalize()).intersectPlane(plane, new THREE.Vector3());
    return (hit ?? new THREE.Vector3(NaN, NaN, NaN)).toArray();
  });
}
