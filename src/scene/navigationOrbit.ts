/**
 * The orbit camera: it turns about one focus point that only deliberate actions move, and it never comes
 * down among the walls. Pure, so the rules can be tested without a browser.
 */
import * as THREE from 'three';
import { halfTan } from './navigation';

/** Radians per CSS pixel of drag (0.35°). */
export const ORBIT_RATE = THREE.MathUtils.degToRad(0.35);
export const PITCH_STEEP = -THREE.MathUtils.degToRad(88);
export const PITCH_FLAT = -THREE.MathUtils.degToRad(8);
export const FOCUS_HEIGHT = 0.8;
export const MIN_DISTANCE = 2.5;
/** How far past the footprint the eye must still clear the walls, and how far the focus may stray. */
const MARGIN = 0.4;
const FOCUS_MARGIN = 1;
/** Outside the margin the lowest eye height eases down over this distance, so the limit never steps. */
const RAMP = 5;
const LOWEST = 0.6;

export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number; ceiling: number; maxDistance: number }

export const floorAt = (b: Bounds, x: number, z: number) => {
  const out = Math.hypot(Math.max(b.minX - MARGIN - x, 0, x - b.maxX - MARGIN), Math.max(b.minZ - MARGIN - z, 0, z - b.maxZ - MARGIN));
  const top = b.ceiling + 0.35;
  return top - (top - LOWEST) * Math.min(1, out / RAMP);
};

export interface Orbit {
  focus: THREE.Vector3;
  /** Camera position relative to the focus, in camera axes, so turning keeps the focus where it is on screen. */
  offset: THREE.Vector3;
  yaw: number;
  /** Pitch asked for; the one in use is steeper when the walls require it. */
  pitch: number;
}

export const createOrbit = (): Orbit => ({ focus: new THREE.Vector3(0, FOCUS_HEIGHT, 0), offset: new THREE.Vector3(0, 0, 10), yaw: 0, pitch: -0.8 });

const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const inverse = new THREE.Quaternion();
const eye = new THREE.Vector3();

const place = (o: Orbit, pitch: number, out: THREE.Vector3) =>
  out.copy(o.offset).applyEuler(euler.set(pitch, o.yaw, 0)).add(o.focus);

const clears = (o: Orbit, b: Bounds, pitch: number) => {
  place(o, pitch, eye);
  return eye.y >= floorAt(b, eye.x, eye.z) - 1e-9;
};

/** The pitch in use: the wanted one, or the nearest steeper one that keeps the eye above the limit. */
export function effectivePitch(o: Orbit, b: Bounds): number {
  if (clears(o, b, o.pitch)) return o.pitch;
  if (!clears(o, b, PITCH_STEEP)) return PITCH_STEEP;
  let low = PITCH_STEEP, high = o.pitch;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (clears(o, b, mid)) low = mid;
    else high = mid;
  }
  return low;
}

/** Camera position for the orbit state; returns the pitch to aim it with (yaw is `o.yaw`). */
export function orbitCamera(o: Orbit, b: Bounds, position: THREE.Vector3): number {
  const pitch = effectivePitch(o, b);
  place(o, pitch, position);
  return pitch;
}

/** Takes over a camera that something else has moved, or moves the focus without moving the camera. */
export function adopt(o: Orbit, position: THREE.Vector3, yaw: number, pitch: number) {
  o.yaw = yaw;
  o.pitch = pitch;
  inverse.setFromEuler(euler.set(pitch, yaw, 0)).invert();
  o.offset.copy(position).sub(o.focus).applyQuaternion(inverse);
}

export function clampFocus(b: Bounds, focus: THREE.Vector3) {
  focus.x = THREE.MathUtils.clamp(focus.x, b.minX - FOCUS_MARGIN, b.maxX + FOCUS_MARGIN);
  focus.z = THREE.MathUtils.clamp(focus.z, b.minZ - FOCUS_MARGIN, b.maxZ + FOCUS_MARGIN);
  focus.y = THREE.MathUtils.clamp(focus.y, 0, b.ceiling);
  return focus;
}

/** A drag of dx, dy pixels: the model follows the pointer. Never changes the distance. */
export function turn(o: Orbit, b: Bounds, dx: number, dy: number) {
  o.yaw -= dx * ORBIT_RATE;
  if (!dy) return;
  o.pitch = THREE.MathUtils.clamp(effectivePitch(o, b) - dy * ORBIT_RATE, PITCH_STEEP, PITCH_FLAT);
  // Stop at the limit rather than banking travel that would have to be undone.
  o.pitch = effectivePitch(o, b);
}

export interface Screen { width: number; height: number; fov: number }

/** Unit-depth world direction through a pixel (relative to the canvas). */
function rayThrough(s: Screen, x: number, y: number, pitch: number, yaw: number, out: THREE.Vector3) {
  const h = halfTan(s.fov);
  return out.set(((x / s.width) * 2 - 1) * h * (s.width / s.height), (1 - (y / s.height) * 2) * h, -1).applyEuler(euler.set(pitch, yaw, 0));
}

const from = new THREE.Vector3();
const to = new THREE.Vector3();
const camera = new THREE.Vector3();

/** Slides the focus over the ground so what was at (x, y) goes to (x + dx, y + dy). */
export function slide(o: Orbit, b: Bounds, s: Screen, x: number, y: number, dx: number, dy: number) {
  const pitch = orbitCamera(o, b, camera);
  const height = Math.max(camera.y - o.focus.y, o.offset.length() * 0.3);
  rayThrough(s, x, y, pitch, o.yaw, from);
  rayThrough(s, x + dx, y + dy, pitch, o.yaw, to);
  // Rays near the horizon would fling the view; hold them to a shallow slope.
  const a = height / Math.max(-from.y, 0.3), c = height / Math.max(-to.y, 0.3);
  o.focus.x += from.x * a - to.x * c;
  o.focus.z += from.z * a - to.z * c;
  clampFocus(b, o.focus);
}

const point = new THREE.Vector3();
const trial = createOrbit();

/**
 * Magnifies by e^amount about the pixel (x, y): the distance to the focus changes evenly and the focus
 * drifts toward the pointer. At any limit nothing moves at all.
 */
export function magnify(o: Orbit, b: Bounds, s: Screen, x: number, y: number, amount: number) {
  const pitch = orbitCamera(o, b, camera);
  const distance = o.offset.length();
  rayThrough(s, x, y, pitch, o.yaw, from);
  // Where the pointer meets the focus's level, else the focus's depth.
  let t = from.y < -0.2 ? (camera.y - o.focus.y) / -from.y : NaN;
  if (!(t > 0 && t < 1.8 * distance)) t = distance / from.length();
  point.copy(camera).addScaledVector(from, t);
  const wanted = THREE.MathUtils.clamp(distance * Math.exp(-amount), Math.min(MIN_DISTANCE, distance), Math.max(b.maxDistance, distance));
  let factor = wanted / distance;
  for (let i = 0; i < 12; i++) {
    trial.focus.copy(o.focus).sub(point).multiplyScalar(factor).add(point);
    trial.offset.copy(o.offset).multiplyScalar(factor);
    trial.yaw = o.yaw;
    const x0 = trial.focus.x, y0 = trial.focus.y, z0 = trial.focus.z;
    clampFocus(b, trial.focus);
    if (Math.abs(trial.focus.x - x0) + Math.abs(trial.focus.y - y0) + Math.abs(trial.focus.z - z0) < 1e-9 && clears(trial, b, pitch)) {
      o.focus.copy(trial.focus);
      o.offset.copy(trial.offset);
      o.pitch = pitch;
      return;
    }
    factor = 1 + (factor - 1) / 2;
  }
}
