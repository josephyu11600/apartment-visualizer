/**
 * Tipping furniture off its feet. `tilt` is [about x (forward/back), then about the item's own z (sideways)],
 * applied inside the item's yaw. The tipped box is re-seated per mount, so the item's origin keeps its meaning.
 */
import * as THREE from 'three';
import type { Dims, Mount, PlacedItem } from './types';

export type Tilt = [x: number, z: number];
export type TiltAxis = 'x' | 'z';

const EPS = 1e-6;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clean = (v: number) => Math.round(v * 1e6) / 1e6;

export const isTilted = (tilt?: Tilt) => !!tilt && (Math.abs(wrap(tilt[0])) > EPS || Math.abs(wrap(tilt[1])) > EPS);

/** Wrapped to a half turn either way; undefined when upright. */
export const normaliseTilt = (tilt?: Tilt): Tilt | undefined => (isTilted(tilt) ? [wrap(tilt![0]), wrap(tilt![1])] : undefined);

export function tiltQuaternion(tilt?: Tilt): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt?.[0] ?? 0, 0, tilt?.[1] ?? 0, 'XYZ'));
}

/** Exact bounding size of the tipped box, in the item's yaw frame. */
export function orientedDims(dims: Dims, tilt?: Tilt): Dims {
  if (!isTilted(tilt)) return [...dims];
  const m = new THREE.Matrix4().makeRotationFromQuaternion(tiltQuaternion(tilt)).elements;
  return [0, 1, 2].map((row) => clean(dims.reduce((sum, size, col) => sum + Math.abs(m[col * 4 + row]!) * size, 0))) as Dims;
}

/** Centre of a box of this size, in asset space, by mount convention. */
const boxCentre = ([, h, d]: Dims, mount: Mount) =>
  new THREE.Vector3(0, mount === 'ceiling' ? -h / 2 : mount === 'wall' ? 0 : h / 2, mount === 'wall' ? d / 2 : 0);

/** Translation that re-seats the rotated box: feet on y = 0, top under the ceiling, or back against the wall. */
export function seatOffset(dims: Dims, tilt: Tilt | undefined, mount: Mount): [number, number, number] {
  if (!isTilted(tilt)) return [0, 0, 0];
  const turned = boxCentre(dims, mount).applyQuaternion(tiltQuaternion(tilt));
  const [x, y, z] = boxCentre(orientedDims(dims, tilt), mount).sub(turned).toArray();
  return [clean(x), clean(y), clean(z)];
}

/** Poses `object`, the model inside the group that carries the item's position and yaw. */
export function applyTilt(object: THREE.Object3D, asset: { mount: Mount }, item: Pick<PlacedItem, 'dims' | 'tilt'>): void {
  object.quaternion.copy(tiltQuaternion(item.tilt));
  object.position.set(...seatOffset(item.dims, item.tilt, asset.mount));
}

/** Takes a point from asset space to world space, changing it in place. */
export function transformPoint(
  point: THREE.Vector3,
  asset: { mount: Mount },
  item: Pick<PlacedItem, 'dims' | 'tilt' | 'position' | 'rotation'>,
): THREE.Vector3 {
  const [x, y, z] = seatOffset(item.dims, item.tilt, asset.mount);
  point.applyQuaternion(tiltQuaternion(item.tilt));
  point.set(point.x + x, point.y + y, point.z + z).applyAxisAngle(new THREE.Vector3(0, 1, 0), item.rotation);
  return point.add(new THREE.Vector3(...item.position));
}

/**
 * Tips by `angle` about the x or z axis the user sees (the yaw frame), so it is always a visible tip,
 * even when the item's own axis now points at the ceiling. That can need the yaw to change too; with
 * `keepYaw` (things on a wall) only the matching tilt angle moves.
 */
export function tipped(rotation: number, tilt: Tilt | undefined, axis: TiltAxis, angle: number, keepYaw = false): { rotation: number; tilt?: Tilt } {
  const [x, z] = tilt ?? [0, 0];
  if (keepYaw) return { rotation, tilt: normaliseTilt(axis === 'x' ? [x + angle, z] : [x, z + angle]) };
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(axis === 'x' ? 1 : 0, 0, axis === 'z' ? 1 : 0), angle);
  const e = new THREE.Euler().setFromQuaternion(turn.multiply(tiltQuaternion(tilt)), 'YXZ');
  // Two yaw/x/z triples describe every orientation; take the one that turns the item least.
  const options = [
    { x: e.x, y: e.y, z: e.z },
    { x: Math.PI - e.x, y: e.y + Math.PI, z: e.z + Math.PI },
  ].map((o) => ({ x: wrap(o.x), y: wrap(o.y), z: wrap(o.z) }));
  const cost = (o: (typeof options)[number]) => Math.abs(o.y) * 10 + Math.abs(o.x) + Math.abs(o.z);
  const best = cost(options[1]!) < cost(options[0]!) - 1e-4 ? options[1]! : options[0]!;
  return { rotation: wrap(rotation + clean(best.y)), tilt: normaliseTilt([clean(best.x), clean(best.z)]) };
}
