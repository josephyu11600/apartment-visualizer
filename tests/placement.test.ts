import { describe, expect, it } from 'vitest';
import demo from '../public/apartments/demo.json';
import { Apartment } from '../src/apartment/schema';
import type { Dims, Mount } from '../src/catalog/types';
import { footprint, resolvePlacement, retilt, toObstacle, wallFaces, type Obstacle, type PlacementInput } from '../src/scene/placement';

const apartment = Apartment.parse(demo);
const SOFA: Dims = [2, 0.8, 0.9];

function place(desired: PlacementInput['desired'], options: Partial<PlacementInput> & { mount?: Mount; rug?: boolean } = {}) {
  const { mount = 'floor', rug, ...rest } = options;
  return resolvePlacement({
    apartment, asset: { mount, solid: !rug, mountHeight: 1.5 }, dims: SOFA, desired, rotation: 0, others: [], snap: true, ...rest,
  });
}

const box = (id: string, x: number, z: number, dims: Dims = [1, 0.7, 1], solid = true): Obstacle => ({
  id, position: [x, 0, z], rotation: 0, dims, mount: 'floor', solid,
});

describe('wallFaces', () => {
  it('offsets faces into rooms and drops the exterior side', () => {
    const west = wallFaces(apartment).filter((f) => f.wallId === 'west');
    expect(west).toHaveLength(1);
    expect(west[0].a[0]).toBeCloseTo(0.125);
    expect(west[0].normal[0]).toBeCloseTo(1);
    expect(wallFaces(apartment).filter((f) => f.wallId === 'bed-west')).toHaveLength(2);
  });
});

describe('floor items', () => {
  it('turns its back to a near wall and sits flush', () => {
    const r = place({ x: 0.7, z: 5 });
    expect(r.rotation).toBeCloseTo(Math.PI / 2);
    expect(r.position[0]).toBeCloseTo(0.125 + 0.01 + 0.45);
    expect(r.valid).toBe(true);
  });

  it('goes flush into a corner', () => {
    const r = place({ x: 0.6, z: 6.4 });
    const quad = footprint([r.position[0], r.position[2]], r.rotation, SOFA[0], SOFA[2]);
    expect(Math.min(...quad.map((p) => p[0]))).toBeCloseTo(0.135);
    expect(Math.max(...quad.map((p) => p[1]))).toBeCloseTo(7.265);
  });

  it('uses a 5 cm grid away from walls, and none with snapping off', () => {
    expect(place({ x: 2.523, z: 4.012 }).position).toEqual([expect.closeTo(2.5), 0, expect.closeTo(4)]);
    expect(place({ x: 2.523, z: 4.012 }, { snap: false }).position).toEqual([2.523, 0, 4.012]);
  });

  it('never passes through a wall', () => {
    const r = place({ x: 4.8, z: 5.5 }, { snap: false });
    expect(r.position[0] + SOFA[0] / 2).toBeLessThanOrEqual(5.04 + 1e-6);
    const outside = place({ x: -3, z: 5 }, { snap: false });
    expect(outside.position[0] - SOFA[0] / 2).toBeGreaterThanOrEqual(0.125 - 1e-6);
  });

  it('aligns edges with a neighbour and reports a guide', () => {
    const r = place({ x: 2.53, z: 4 }, { dims: [1, 0.7, 1], others: [box('a', 2.5, 2.5)] });
    expect(r.position[0]).toBeCloseTo(2.5);
    expect(r.guides.length).toBeGreaterThan(0);
  });

  it('flags overlap with furniture and fixtures, allowing 1 cm', () => {
    const others = [box('a', 2.5, 4)];
    expect(place({ x: 2.9, z: 4.1 }, { others, snap: false }).valid).toBe(false);
    expect(place({ x: 3.995, z: 4 }, { others, snap: false }).valid).toBe(true);
    expect(place({ x: 2, z: 0.9 }, { snap: false }).valid).toBe(false);
  });

  it('lets rugs lie under anything', () => {
    expect(place({ x: 2.5, z: 4 }, { rug: true, others: [box('a', 2.5, 4)] }).valid).toBe(true);
    expect(place({ x: 2.5, z: 4 }, { others: [box('rug', 2.5, 4, [2, 0.02, 2], false)] }).valid).toBe(true);
  });
});

describe('other mounts', () => {
  const art: Dims = [0.8, 0.6, 0.04];
  const west = { mount: 'wall' as const, dims: art, hitNormal: [1, 0, 0] as [number, number, number] };

  it('glues wall items to the face, using mountHeight for a first drop', () => {
    const r = place({ x: 0.125, z: 2.02 }, west);
    expect(r.position[0]).toBeCloseTo(0.127);
    expect(r.position[1]).toBe(1.5);
    expect(r.position[2]).toBeCloseTo(2, 1);
    expect(r.rotation).toBeCloseTo(Math.PI / 2);
    expect(r.valid).toBe(true);
  });

  it('keeps wall items under the ceiling and flags openings', () => {
    expect(place({ x: 0.125, y: 5, z: 2 }, west).position[1]).toBeCloseTo(2.4);
    // The west window spans z = 4.3 to 6.1.
    expect(place({ x: 0.125, y: 1.5, z: 5.2 }, west).valid).toBe(false);
    expect(place({ x: 0.125, y: 1.5, z: 3 }, west).valid).toBe(true);
  });

  it('hangs ceiling items at room height and rests surface items on what is below', () => {
    expect(place({ x: 2.5, z: 4 }, { mount: 'ceiling', dims: [0.5, 0.4, 0.5] }).position[1]).toBe(2.7);
    const r = place({ x: 2.5, z: 4 }, { mount: 'surface', dims: [0.2, 0.4, 0.2], others: [box('table', 2.5, 4)] });
    expect(r.position[1]).toBeCloseTo(0.7);
    expect(r.valid).toBe(true);
  });
});

describe('tipped items', () => {
  const BOOKCASE: Dims = [0.8, 1.8, 0.3];
  const item = { id: 'b', assetId: 'x', position: [4, 0, 5] as [number, number, number], rotation: 0, dims: BOOKCASE };
  const asset = { mount: 'floor' as const, solid: true };

  it('becomes a low bench that things stand on', () => {
    const bench = toObstacle({ ...item, tilt: [Math.PI / 2, 0] }, asset);
    expect(bench.dims[1]).toBeCloseTo(0.3);
    expect(bench.dims[2]).toBeCloseTo(1.8);
    const vase = place({ x: 4, z: 5.6 }, { mount: 'surface', dims: [0.2, 0.3, 0.2], others: [bench] });
    expect(vase.position[1]).toBeCloseTo(0.3);
    expect(vase.valid).toBe(true);
  });

  it('backs out of a wall it now reaches', () => {
    const against = { ...item, position: [0.3, 0, 5] as [number, number, number], rotation: Math.PI / 2 };
    const next = retilt(apartment, asset, against, { rotation: Math.PI / 2, tilt: [Math.PI / 2, 0] }, []);
    expect(next.position[0]).toBeCloseTo(0.125 + 0.9, 2);
    expect(next.position[1]).toBe(0);
  });
});
