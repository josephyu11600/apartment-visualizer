import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { solveCameras, trace, type Coordinate, type Mark } from '../scripts/furniture/camera';
import { band, cushion, loft, outline, pad, post, profile, rail, roundedRect } from '../scripts/furniture/kit';

/** Volume enclosed by a surface; negative when it faces inwards. */
function volume(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let sum = 0;
  for (let i = 0; i < p.count; i += 3) sum += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6;
  return sum;
}
const size = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!.getSize(new THREE.Vector3()).toArray(); };

describe('solveCameras', () => {
  const W = 900, H = 700;
  const shoot = (position: [number, number, number], shift: number) => {
    const camera = new THREE.PerspectiveCamera(28, W / H, 0.1, 100);
    camera.position.set(...position);
    camera.lookAt(0, 0.4, 0);
    camera.updateMatrixWorld();
    camera.projectionMatrix.elements[9] = shift;
    return (world: [number, number, number]): [number, number] => { const v = new THREE.Vector3(...world).project(camera); return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]; };
  };
  // A table 80 × 60 cm and 72 cm high, whose height and depth are not given.
  const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [0, 1].map((y) => [x, y, z] as const)));
  const marks = (see: ReturnType<typeof shoot>): Mark[] => corners.map(([x, y, z]) => ({
    pixel: see([x * 0.4, y * 0.72, z * 0.3]),
    world: [x * 0.4, y ? 'top' : 0, z < 0 ? '-deep' : 'deep'] as [Coordinate, Coordinate, Coordinate],
  }));
  const shots = [shoot([1.6, 1.3, 2.4], -0.2), shoot([-2, 0.9, 1.9], 0)].map((see) => ({ marks: marks(see), width: W, height: H }));
  const { fits, sizes } = solveCameras(shots, { top: [0.65, 0.2], deep: [0.38, 0.2] });

  it('finds the camera, also through a shifted lens', () => { for (const fit of fits) expect(fit.miss).toBeLessThan(0.1); });
  it('works out sizes nobody stated', () => {
    expect(sizes.top).toBeCloseTo(0.72, 2);
    expect(sizes.deep).toBeCloseTo(0.3, 2);
  });
  it('reads real positions off a flat face', () => {
    const at = shoot([1.6, 1.3, 2.4], -0.2)([0.4, 0.5, 0.1]);
    const [point] = trace(fits[0]!, shots[0]!, 'x', 0.4, [at]);
    expect(point![1]).toBeCloseTo(0.5, 2);
    expect(point![2]).toBeCloseTo(0.1, 2);
  });
});

describe('furniture shapes', () => {
  it('rounds corners without leaving the outline', () => {
    const path = profile([[0, 0], [1, 0, 0.1], [1, 1]]);
    expect(Math.min(...path.map((p) => p.distanceTo(new THREE.Vector2(1, 0))))).toBeCloseTo(0.1 * (Math.SQRT2 - 1), 3);
    expect(Math.max(...path.map((p) => p.x))).toBeLessThanOrEqual(1 + 1e-9);
  });
  it('makes bands, rails and posts at their size, facing out', () => {
    const strip = band([[-0.5, 0], [0.5, 0]], 0.06, 0.02);
    expect(size(strip).map((v) => +v.toFixed(3))).toEqual([0.06, 0.02, 1]);
    expect(volume(strip)).toBeCloseTo(0.06 * 0.02, 4);
    const slat = rail(0.5, 0.05, 0.01);
    expect(size(slat).map((v) => +v.toFixed(3))).toEqual([0.5, 0.05, 0.01]);
    expect(volume(slat)).toBeGreaterThan(0);
    const leg = post([0.3, 0, 0.3], [0.2, 0.7, 0.2], roundedRect(0.04, 0.04, 0.005));
    expect(size(leg)[1]).toBeCloseTo(0.7);
    expect(volume(leg)).toBeGreaterThan(0);
  });
  it('skins a solid over outlines, facing out whichever way they run', () => {
    const square = (z: number, k: number) => ([[0, 0], [k, 0], [k, k], [0, k]] as const).map(([x, y]): [number, number, number] => [x, y, z]);
    for (const sections of [[square(0, 1), square(1, 1)], [square(1, 1), square(0, 1)], [square(0, 1).toReversed(), square(1, 1).toReversed()]])
      expect(volume(loft(sections))).toBeCloseTo(1, 6);
  });
  it('swells a cushion smoothly, seams included, for an L shape as well', () => {
    for (const corners of [[[0, 0, 0.04], [0.6, 0, 0.04], [0.6, 0.6, 0.04], [0, 0.6, 0.04]], [[0, 0, 0.04], [0.6, 0, 0.04], [0.6, 0.3, 0.03], [0.7, 0.3, 0.03], [0.7, 0.6, 0.04], [0, 0.6, 0.04]]] as [number, number, number][][]) {
      const [body, ...piping] = cushion(outline(corners), 0.1, { crown: 0.05, under: 0, puff: 0, wrinkle: 0 });
      const [width, height, depth] = size(body!);
      expect(width).toBeCloseTo(Math.max(...corners.map((c) => c[0])), 2);
      expect(depth).toBeCloseTo(0.6, 2);
      expect(height).toBeCloseTo(0.15, 2);
      expect(volume(body!)).toBeGreaterThan(0);
      expect(piping).toHaveLength(2);
    }
  });
  it('lays a cushion on the front of a back traced from the top down', () => {
    const [top, under] = pad([[0, 1], [0, 0]], 0.5, 0.05, { piping: 0 });
    top!.computeBoundingBox();
    expect(top!.boundingBox!.max.z).toBeGreaterThan(0.045);
    expect(volume(top!) + volume(under!)).toBeGreaterThan(0);
  });
});
