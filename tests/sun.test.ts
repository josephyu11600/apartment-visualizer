import { describe, expect, it } from 'vitest';
import { computeSky, skyTexture, solarPosition, sunDirection } from '../src/scene/sun';

const site = { latitude: 40.71, longitude: -73.96, utcOffset: -4, northOffset: 0, floorElevation: 10 };
const deg = 180 / Math.PI;

describe('sun', () => {
  it('matches the NYC summer solstice noon altitude and is due south', () => {
    const p = solarPosition(172, 12.97, site.latitude, site.longitude, site.utcOffset);
    expect(p.altitude * deg).toBeCloseTo(72.7, 0);
    expect(Math.abs(p.azimuth * deg - 180)).toBeLessThan(3);
  });
  it('rises in the east and sets in the west', () => {
    expect(solarPosition(80, 9, site.latitude, site.longitude, -4).azimuth * deg).toBeLessThan(180);
    expect(solarPosition(80, 17, site.latitude, site.longitude, -4).azimuth * deg).toBeGreaterThan(180);
  });
  it('maps compass to plan: south is +z, and rotates with the building', () => {
    const south = sunDirection(0, Math.PI, 0);
    expect(south.z).toBeCloseTo(1);
    // Plan top faces east, so south is to the plan's right.
    expect(sunDirection(0, Math.PI, 90).x).toBeCloseTo(1);
  });
  it('has plausible, finite light levels all day', () => {
    for (const weather of ['clear', 'hazy', 'overcast'] as const) for (let time = 0; time < 24; time += 0.5) {
      const sky = computeSky({ time, day: 172, weather, exposure: 0, lampsOn: true }, site);
      const out = [0, 0, 0];
      for (const y of [-1, -0.05, 0, 0.3, 1]) {
        sky.radiance(Math.sqrt(1 - y * y), y, 0, out);
        for (const v of out) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(200); }
      }
      expect(sky.lightIntensity).toBeLessThan(130);
    }
    expect(computeSky({ time: 13, day: 172, weather: 'clear', exposure: 0, lampsOn: true }, site).lightIntensity).toBeGreaterThan(70);
  });
  it('gets properly dark: twilight sky is far dimmer than day, and night dimmer than a lamp-lit room', () => {
    const zenith = (time: number) => { const o = [0, 0, 0]; computeSky({ time, day: 172, weather: 'clear', exposure: 0, lampsOn: true }, site).radiance(0, 1, 0, o); return o[1]!; };
    expect(zenith(13)).toBeGreaterThan(1);
    expect(zenith(21.2)).toBeLessThan(zenith(13) / 300);
    expect(zenith(23.5)).toBeLessThan(0.0001);
  });
  it('refreshes a reused sky texture: new pixels, new version, and cached conversions dropped', () => {
    const at = (time: number) => computeSky({ time, day: 172, weather: 'clear', exposure: 0, lampsOn: true }, site);
    const texture = skyTexture(at(13), undefined, 32);
    let disposed = 0;
    texture.addEventListener('dispose', () => disposed++);
    const { version } = texture;
    const noon = (texture.image.data as Float32Array)[4 * 32 * 12]!;
    expect(skyTexture(at(22), texture, 32)).toBe(texture);
    expect((texture.image.data as Float32Array)[4 * 32 * 12]!).toBeLessThan(noon / 1000);
    expect(texture.version).toBeGreaterThan(version);
    expect(disposed).toBe(1);
  });
  it('dims steadily through dusk, never more than about two stops per ten minutes', () => {
    const zenith = (time: number) => { const o = [0, 0, 0]; computeSky({ time, day: 172, weather: 'clear', exposure: 0, lampsOn: true }, site).radiance(0, 1, 0, o); return o[1]!; };
    for (let time = 19; time < 21.5; time += 1 / 6) {
      const ratio = zenith(time) / zenith(time + 1 / 6);
      expect(ratio).toBeGreaterThan(1);
      expect(ratio).toBeLessThan(5.5);
    }
  });
});
