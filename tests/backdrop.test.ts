import { expect, it } from 'vitest';
import { backdropColors } from '../src/scene/backdrop';
import { computeSky } from '../src/scene/sun';

const site = { latitude: 37.8, longitude: -122.27, utcOffset: -7, northOffset: 80, floorElevation: 97 };
const at = (time: number, weather: 'clear' | 'overcast' = 'clear') => backdropColors(computeSky({ time, day: 172, weather, exposure: 0, lampsOn: true }, site));
const light = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

it('follows the light outdoors', () => {
  expect(at(13).top.b).toBeGreaterThan(at(13).top.r * 1.1); // blue by day
  expect(at(20.4).bottom.r).toBeGreaterThan(at(20.4).bottom.b * 1.2); // warm at sunset
  const grey = at(13, 'overcast').top;
  expect(Math.abs(grey.r - grey.b)).toBeLessThan(0.08);
  const levels = [13, 20, 20.75, 21.25, 23].map((t) => light(at(t).top));
  levels.slice(1).forEach((v, i) => expect(v).toBeLessThan(levels[i]!));
  expect(levels.at(-1)).toBeLessThan(0.02);
});
