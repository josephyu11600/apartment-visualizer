import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyTilt, normaliseTilt, orientedDims, seatOffset, tiltQuaternion, tipped, transformPoint, type Tilt } from '../src/catalog/orientation';
import type { Dims, Mount } from '../src/catalog/types';

const BOOKCASE: Dims = [0.8, 1.8, 0.3];
const HALF = Math.PI / 2;
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 5));

/** World-less bounds of the asset-space box after applyTilt. */
function seatedBounds(dims: Dims, tilt: Tilt, mount: Mount) {
  const [w, h, d] = dims;
  const geometry = new THREE.BoxGeometry(w, h, d).translate(0, mount === 'ceiling' ? -h / 2 : mount === 'wall' ? 0 : h / 2, mount === 'wall' ? d / 2 : 0);
  const mesh = new THREE.Mesh(geometry);
  applyTilt(mesh, { mount }, { dims, tilt });
  mesh.updateMatrixWorld();
  return new THREE.Box3().setFromObject(mesh, true);
}

describe('orientedDims', () => {
  it('leaves an upright box alone', () => expect(orientedDims(BOOKCASE)).toEqual(BOOKCASE));
  it('swaps sizes on quarter turns', () => {
    close(orientedDims(BOOKCASE, [HALF, 0]), [0.8, 0.3, 1.8]);
    close(orientedDims(BOOKCASE, [0, HALF]), [1.8, 0.8, 0.3]);
    close(orientedDims(BOOKCASE, [Math.PI, 0]), BOOKCASE);
  });
  it('is exact at any angle', () => {
    const tilt: Tilt = [0.4, -1.1];
    const size = seatedBounds(BOOKCASE, tilt, 'floor').getSize(new THREE.Vector3());
    close(orientedDims(BOOKCASE, tilt), size.toArray());
  });
});

describe('seating', () => {
  const tilt: Tilt = [0.7, 0.3];
  const [w, h, d] = orientedDims(BOOKCASE, tilt);
  it('rests on the floor, centred', () => {
    const box = seatedBounds(BOOKCASE, tilt, 'floor');
    close(box.min.toArray(), [-w / 2, 0, -d / 2]);
  });
  it('hangs from the ceiling', () => close(seatedBounds(BOOKCASE, tilt, 'ceiling').max.toArray(), [w / 2, 0, d / 2]));
  it('keeps its back on the wall', () => close(seatedBounds(BOOKCASE, tilt, 'wall').min.toArray(), [-w / 2, -h / 2, 0]));
  it('needs no offset upright', () => expect(seatOffset(BOOKCASE, undefined, 'floor')).toEqual([0, 0, 0]));
});

describe('transformPoint', () => {
  it('puts the top of an upside-down lamp on the floor', () => {
    const p = transformPoint(new THREE.Vector3(0, 1.8, 0), { mount: 'floor' }, { dims: BOOKCASE, tilt: [Math.PI, 0], position: [2, 0, 3], rotation: 1 });
    close(p.toArray(), [2, 0, 3]);
  });
});

/** Where the item's own up axis ends up in the room. */
const up = (rotation: number, tilt?: Tilt) => new THREE.Vector3(0, 1, 0).applyQuaternion(tiltQuaternion(tilt)).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotation);

describe('tipped', () => {
  it('adds straight to the angle from upright, without turning', () => {
    const once = tipped(0.5, undefined, 'x', HALF);
    const twice = tipped(once.rotation, once.tilt, 'x', HALF);
    expect(once.rotation).toBeCloseTo(0.5);
    close(once.tilt!, [HALF, 0]);
    expect(twice.rotation).toBeCloseTo(0.5);
    close(twice.tilt!, [Math.PI, 0]);
  });
  it('still tips sideways when already on its back', () => {
    const next = tipped(0, [-HALF, 0], 'z', HALF);
    // A roll: still lying down, now with its width standing upright.
    const across = new THREE.Vector3(1, 0, 0).applyQuaternion(tiltQuaternion(next.tilt)).applyAxisAngle(new THREE.Vector3(0, 1, 0), next.rotation);
    expect(Math.abs(across.y)).toBeCloseTo(1);
    expect(up(next.rotation, next.tilt).y).toBeCloseTo(0);
  });
  it('keeps the yaw on a wall', () => expect(tipped(1, [HALF, 0], 'z', HALF, true).rotation).toBe(1));
  it('forgets a full turn', () => expect(normaliseTilt([Math.PI * 2, 0])).toBeUndefined());
});
