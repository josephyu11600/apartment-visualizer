import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Apartment } from '../src/apartment/schema';
import { adaptation, insetToFaces, lightingZones } from '../src/scene/LightingController';

it('lights open-plan rooms as one zone and walled rooms separately', () => {
  const demo = Apartment.parse(JSON.parse(readFileSync('public/apartments/demo.json', 'utf8')));
  const zones = lightingZones(demo);
  expect(zones).toHaveLength(3);
  expect(zones[0]).toEqual({ x0: 0, x1: 6.7, z0: 0, z1: 7.4 });
  const inner = insetToFaces(zones[0]!, demo);
  expect(inner.x0).toBeCloseTo(0.125);
  expect(inner.x1).toBeCloseTo(6.64);
});

it('exposes dim rooms properly by day but lets the evening get dark', () => {
  expect(adaptation(4, 0)).toBe(4);
  for (let s = 1; s < 20; s++) {
    expect(adaptation(s, 20)).toBeLessThan(s);
    expect(adaptation(s, 20)).toBeGreaterThan(adaptation(s - 1, 20));
    expect(adaptation(10, s)).toBeLessThanOrEqual(adaptation(10, s - 1));
  }
});
