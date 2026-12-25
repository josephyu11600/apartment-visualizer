import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Apartment } from '../src/apartment/schema';
import { apertures, daylightThrough, LightEstimate, luminance, type ZoneLight } from '../src/scene/lightEstimate';
import { probeGain } from '../src/scene/shaderPatches';
import { computeSky, skyTexture } from '../src/scene/sun';

const load = (name: string) => Apartment.parse(JSON.parse(readFileSync(`public/apartments/${name}.json`, 'utf8')));
const studio = load('1900-broadway-studio');
const at = (time: number) => computeSky({ time, day: 172, weather: 'clear', lampsOn: true, exposure: 0 }, studio.site);
const light = (day: number, lamps: number): ZoneLight => ({ day: new THREE.Vector3(day, day, day), lamps: new THREE.Vector3(lamps, lamps, lamps) });

describe('light estimate', () => {
  it('finds outside windows, with normals pointing away from the rooms', () => {
    const [window, ...rest] = apertures(studio);
    expect(rest).toHaveLength(0);
    // The studio's only window is at the top of the plan.
    expect(window!.nz).toBeCloseTo(-1);
    expect(apertures(load('demo')).length).toBeGreaterThan(1);
  });

  it('follows the day smoothly, never doubling much faster than every five minutes', () => {
    const windows = apertures(studio);
    const values = Array.from({ length: 12 * 15 }, (_, i) => luminance(daylightThrough(windows, at(6.5 + i / 12))));
    for (let i = 1; i < values.length; i++) expect(Math.abs(Math.log2(values[i]! / values[i - 1]!))).toBeLessThan(1.25);
    expect(luminance(daylightThrough(windows, at(1)))).toBeLessThan(luminance(daylightThrough(windows, at(12))) / 1e4);
  });

  it('learns from what was measured, for whichever light dominates', () => {
    const e = new LightEstimate(true);
    e.learn(light(100, 0), 0.09);
    expect(e.day).toBeCloseTo(0.0009);
    e.learn(light(0, 2), 0.004);
    expect(e.lamps).toBeCloseTo(0.002);
    expect(e.day).toBeCloseTo(0.0009);
    expect(e.change(light(50, 0), light(100, 0))).toBeCloseTo(0.5, 2);
  });

  it('keeps a windowless room steady until it has been seen to borrow daylight', () => {
    const e = new LightEstimate(false);
    e.learn(light(100, 0), 0.05);
    expect(e.change(light(1, 0), light(100, 0))).toBeCloseTo(1);
    e.learn(light(10, 0), 0.005);
    expect(e.change(light(100, 0), light(10, 0))).toBeCloseTo(10, 1);
  });

  it('dims an open windowless room with the daylight from the first evening on', () => {
    const e = new LightEstimate(false, true);
    e.learn(light(60, 0), 0.06);
    expect(e.change(light(0.001, 0), light(60, 0))).toBeLessThan(0.05);
  });
});

it('the quick sky matches the full one closely', () => {
  const sky = at(18);
  const full = skyTexture(sky, undefined, 128).image.data as Float32Array;
  const quick = skyTexture(sky, undefined, 128, true).image.data as Float32Array;
  let error = 0, sum = 0;
  // Upper half only: the horizon line itself is naturally softer.
  for (let i = 128 * 4 * 36; i < full.length; i++) { error += Math.abs(full[i]! - quick[i]!); sum += full[i]!; }
  expect(error / sum).toBeLessThan(0.03);
});

it('gives every material the same live bounce gains', () => {
  const copy = THREE.UniformsUtils.clone(THREE.ShaderLib.physical.uniforms) as Record<string, { value: Array<{ toArray(out: number[], at: number): number[] }> }>;
  probeGain[1]!.set(2, 3, 4);
  expect(copy.probeGain!.value[1]!.toArray([], 0)).toEqual([2, 3, 4]);
  probeGain[1]!.set(1, 1, 1);
});
