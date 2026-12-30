/** Pure camera navigation maths, plus the live flags the renderer reads. */
import * as THREE from 'three';
import { roomAt } from '../apartment/geometry';
import type { Apartment, Vec2 } from '../apartment/schema';

/** Live state, read without React. `moving` stays true for SETTLE_MS after the last input, inertia or flight. */
export const navigation = {
  moving: false,
  lastInput: -1e9,
  /** Virtual joystick for walk mode, -1..1: x strafes right, y walks forward. A touch UI just writes to it. */
  stick: { x: 0, y: 0 },
};
export const SETTLE_MS = 150;

/** How far a finger may wobble and still count as a tap, in pixels. */
export const TOUCH_SLOP = 9;

export const halfTan = (fov: number) => Math.tan(THREE.MathUtils.degToRad(fov) / 2);

// ---------------------------------------------------------------- wheel

export type WheelKind = 'pinch' | 'mouse' | 'trackpad';
export interface WheelSample {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  /** Legacy Chrome/Safari field: ±120 per mouse notch, -3 × deltaY on a trackpad. */
  wheelDeltaY?: number;
  timeStamp: number;
}
export interface WheelMemory { kind: WheelKind; time: number }

/** Events closer together than this belong to one gesture, from one device. */
const BURST_MS = 250;

export function classifyWheel(e: WheelSample, previous: WheelMemory | null): WheelKind {
  if (e.ctrlKey) return 'pinch';
  if (e.deltaMode !== 0) return 'mouse';
  if (previous && previous.kind !== 'pinch' && e.timeStamp - previous.time < BURST_MS) return previous.kind;
  // Shift+wheel arrives on the X axis, so judge whichever axis moved.
  const step = e.deltaY || e.deltaX;
  if (e.deltaX !== 0 && e.deltaY !== 0) return 'trackpad';
  const legacy = e.wheelDeltaY;
  if (legacy) {
    if (Math.abs(legacy + 3 * e.deltaY) <= 1) return 'trackpad';
    if (legacy % 120 === 0) return 'mouse';
  }
  const size = Math.abs(step);
  // macOS line steps reach the page as multiples of 4.000244140625.
  if (size >= 4 && Math.abs(size / 4.000244140625 - Math.round(size / 4.000244140625)) < 1e-6 && !Number.isInteger(size)) return 'mouse';
  return Number.isInteger(size) && size >= 50 && e.deltaX === 0 ? 'mouse' : 'trackpad';
}

// ---------------------------------------------------------------- two fingers

export interface Fingers { x: number; y: number; span: number; angle: number }
export type TwoFingerKind = 'zoom' | 'turn' | 'twist';
const TWO_FINGER_SLOP = 8;

/**
 * What two fingers are doing, judged by what they have done most of since they landed: spreading, moving together or
 * twisting. Null until it is clear. A gesture then stays that kind, so zooming never turns the view and turning never zooms.
 */
export function classifyFingers(from: Fingers, to: Fingers): TwoFingerKind | null {
  const zoom = Math.abs(to.span - from.span) / 2;
  const turn = Math.hypot(to.x - from.x, to.y - from.y);
  const twist = (Math.abs(turnBetween(from.angle, to.angle)) * from.span) / 2;
  const most = Math.max(zoom, turn, twist);
  if (most < TWO_FINGER_SLOP) return null;
  // With one finger resting, the middle moves as much as the fingers spread or twist: that is no drag.
  if (turn > 1.2 * Math.max(zoom, twist)) return 'turn';
  return zoom >= twist ? 'zoom' : 'twist';
}

/** Shortest way round from one angle to another. */
export const turnBetween = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

// ---------------------------------------------------------------- camera moves

/** Position plus a level-horizon orientation. */
export interface View {
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
}

export const forwardOf = (yaw: number, pitch: number, out: THREE.Vector3) =>
  out.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));

/** Screen-parallel move that keeps a point at `depth` (along the view axis) under a pointer moved by dx, dy. */
export function panBy(view: View, dx: number, dy: number, depth: number, fov: number, viewportHeight: number) {
  const perPixel = (2 * Math.max(depth, 0.3) * halfTan(fov)) / viewportHeight;
  const x = -dx * perPixel;
  const y = dy * perPixel;
  const sy = Math.sin(view.yaw), cy = Math.cos(view.yaw), sp = Math.sin(view.pitch), cp = Math.cos(view.pitch);
  view.position.x += cy * x + sy * sp * y;
  view.position.y += cp * y;
  view.position.z += -sy * x + cy * sp * y;
}

/**
 * Turns the view so the picture follows the pointer: sideways only ever turns, up and down only ever tilts. (Pinning the exact
 * grabbed point instead makes sideways drags near the top or bottom of the screen drift the view up or down.)
 */
export function turnBy(view: { yaw: number; pitch: number }, dx: number, dy: number, fov: number, viewportHeight: number) {
  const perPixel = (2 * halfTan(fov)) / viewportHeight;
  view.yaw += dx * perPixel;
  view.pitch = THREE.MathUtils.clamp(view.pitch + dy * perPixel, -1.3, 1.3);
}

export interface WallPlan {
  a: Vec2;
  b: Vec2;
  /** Unit direction out of the apartment, for walls with a room on one side only. */
  out: Vec2 | null;
}

// ---------------------------------------------------------------- dollhouse

export interface WallPlan {
  a: Vec2;
  b: Vec2;
  /** Unit direction out of the apartment, for walls with a room on one side only. */
  out: Vec2 | null;
}

// ---------------------------------------------------------------- diving into a room

export const EYE_HEIGHT = 1.45;
export const EYE_PITCH = -0.175;

/** Pitch on the way down: `base` at `top` and above, easing to eye level. Depends on height alone, so it reverses. */
export function divePitch(y: number, top: number, base: number): number {
  const t = THREE.MathUtils.clamp((top - y) / (top - EYE_HEIGHT - 0.1), 0, 1);
  return base + (EYE_PITCH - base) * t * t * (3 - 2 * t);
}

/**
 * Yaw that shows the point `dx, dy, dz` from the eye at horizontal screen position `u`
 * (camera-space x over depth), for a given pitch.
 */
export function yawToAim(dx: number, dy: number, dz: number, u: number, pitch: number): number {
  const h = Math.hypot(dx, dz) || 1e-6;
  const k = u * Math.cos(pitch);
  const off = Math.atan(k) + Math.asin(THREE.MathUtils.clamp((u * dy * Math.sin(pitch)) / (h * Math.hypot(1, k)), -1, 1));
  return Math.atan2(-dx, -dz) + off;
}

// ---------------------------------------------------------------- dollhouse

/**
 * Whether an exterior wall faces the viewer and so comes off the dollhouse. Partitions never do. It depends
 * only on the side the viewer is on, with a margin, so nothing flickers during a drag.
 */
export function wallHidden(w: WallPlan, eye: THREE.Vector3, hidden: boolean): boolean {
  if (!w.out) return false;
  const beyond = (eye.x - (w.a[0] + w.b[0]) / 2) * w.out[0] + (eye.z - (w.a[1] + w.b[1]) / 2) * w.out[1];
  return beyond > (hidden ? 0 : 0.35);
}

/** Unit direction out of the apartment for walls with a room on one side only, else null. */
export function outward(a: Apartment, wallId: string, normal: Vec2, mid: Vec2): Vec2 | null {
  const wall = a.walls.find((w) => w.id === wallId);
  const off = (wall?.thickness ?? a.defaults.wallThickness) / 2 + 0.08;
  const length = wall ? Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]) : 0;
  const dir: Vec2 = wall && length ? [(wall.end[0] - wall.start[0]) / length, (wall.end[1] - wall.start[1]) / length] : [0, 0];
  // Sample along the whole wall: one midpoint can sit on a room boundary.
  const indoor = (side: number) => [-0.35, -0.15, 0.05, 0.25, 0.4].some((t) => {
    const room = roomAt(a, mid[0] + dir[0] * t * length + normal[0] * off * side, mid[1] + dir[1] * t * length + normal[1] * off * side);
    return !!room && !room.outdoor;
  });
  const left = indoor(1);
  const right = indoor(-1);
  if (left === right) return null;
  return left ? [-normal[0], -normal[1]] : normal;
}
