import * as THREE from 'three';
import type { Apartment } from '../apartment/schema.ts';
import type { Environment, Weather } from '../store.ts';

const RAD = Math.PI / 180;

/** Solar altitude and compass azimuth (radians) from local clock time. NOAA low-accuracy equations, ~0.3° error. */
export function solarPosition(day: number, time: number, latitude: number, longitude: number, utcOffset: number) {
  const g = (2 * Math.PI / 365) * (day - 1 + (time - 12) / 24);
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const declination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const solarMinutes = time * 60 + equationOfTime + 4 * longitude - 60 * utcOffset;
  const hourAngle = (solarMinutes / 4 - 180) * RAD;
  const lat = latitude * RAD;
  const altitude = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle));
  const azimuth = Math.atan2(-Math.cos(declination) * Math.sin(hourAngle), Math.sin(declination) * Math.cos(lat) - Math.cos(declination) * Math.sin(lat) * Math.cos(hourAngle));
  return { altitude, azimuth: (azimuth + 2 * Math.PI) % (2 * Math.PI) };
}

/** Unit vector pointing AT the sun in world space. Plan top (−z) has compass bearing `northOffset`. */
export function sunDirection(altitude: number, azimuth: number, northOffset: number) {
  const a = azimuth - northOffset * RAD;
  return new THREE.Vector3(Math.sin(a) * Math.cos(altitude), Math.sin(altitude), -Math.cos(a) * Math.cos(altitude));
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Sky brightness relative to full day by solar altitude. Twilight falls about tenfold every 2–3°, so interpolate in log space. */
const TWILIGHT: Array<[degrees: number, factor: number]> = [[-18, 1e-7], [-12, 1.5e-6], [-9, 3e-5], [-6, 7e-4], [-3, 0.012], [0, 0.14], [6, 0.75], [12, 1]];
function twilight(degrees: number) {
  if (degrees <= TWILIGHT[0]![0]) return 0;
  for (let i = 1; i < TWILIGHT.length; i++) {
    const [d1, f1] = TWILIGHT[i]!, [d0, f0] = TWILIGHT[i - 1]!;
    if (degrees <= d1) return Math.exp(Math.log(f0) + (Math.log(f1) - Math.log(f0)) * (degrees - d0) / (d1 - d0));
  }
  return 1;
}

const TURBIDITY: Record<Weather, number> = { clear: 2.1, hazy: 6, overcast: 10 };

export interface SkyState {
  sunDirection: THREE.Vector3;
  altitude: number;
  /** Direct sun (or moon) light: linear colour and illuminance in klx. */
  lightDirection: THREE.Vector3;
  lightColor: THREE.Color;
  lightIntensity: number;
  /** Approximate light from the whole sky on open ground, klx. */
  skyIlluminance: number;
  /** 1 at night, 0 in daylight. */
  night: number;
  radiance(x: number, y: number, z: number, out: Float32Array | number[]): void;
}

/** Preetham sky calibrated so that values are kilonits and match the direct sun in klx. */
export function computeSky(env: Environment, site: Apartment['site']): SkyState {
  const { altitude, azimuth } = solarPosition(env.day, env.time, site.latitude, site.longitude, site.utcOffset);
  const dir = sunDirection(altitude, azimuth, site.northOffset);
  const degrees = altitude / RAD;
  const daylight = twilight(degrees);
  const night = 1 - smooth(-10, -1, degrees);
  const overcast = env.weather === 'overcast' ? 1 : env.weather === 'hazy' ? 0.25 : 0;

  // Direct beam: Kasten–Young air mass with per-channel extinction, so low sun goes orange by itself.
  const airMass = 1 / (Math.max(0.0, Math.sin(altitude)) + 0.50572 * Math.pow(Math.max(0.1, degrees + 6.07995), -1.6364));
  const haze = env.weather === 'clear' ? 0.09 : 0.26;
  const beam = [0.05, 0.093, 0.165].map((rayleigh) => Math.exp(-(rayleigh + haze) * airMass));
  const peak = Math.max(...beam, 1e-6);
  const visibleSun = smooth(-0.6, 1.5, degrees) * (env.weather === 'overcast' ? 0 : 1);
  const sunIntensity = 125 * peak * visibleSun;
  const moon = night * (1 - overcast) * 0.0002;
  const useMoon = sunIntensity < 2e-4;
  const moonDirection = sunDirection(42 * RAD, (azimuth + Math.PI) % (2 * Math.PI), site.northOffset);

  // Preetham luminance distribution in sRGB-ish chromaticity.
  const T = TURBIDITY[env.weather];
  const thetaS = Math.PI / 2 - Math.max(altitude, 0.5 * RAD);
  const perez = (A: number, B: number, C: number, D: number, E: number) => (cosT: number, gamma: number, cosG: number) =>
    (1 + A * Math.exp(B / Math.max(cosT, 0.02))) * (1 + C * Math.exp(D * gamma) + E * cosG * cosG);
  const FY = perez(0.1787 * T - 1.463, -0.3554 * T + 0.4275, -0.0227 * T + 5.3251, 0.1206 * T - 2.5771, -0.067 * T + 0.3703);
  const Fx = perez(-0.0193 * T - 0.2592, -0.0665 * T + 0.0008, -0.0004 * T + 0.2125, -0.0641 * T - 0.8989, -0.0033 * T + 0.0452);
  const Fy = perez(-0.0167 * T - 0.2608, -0.095 * T + 0.0092, -0.0079 * T + 0.2102, -0.0441 * T - 1.6537, -0.0109 * T + 0.0529);
  const chi = (4 / 9 - T / 120) * (Math.PI - 2 * thetaS);
  const Yz = Math.max(0.4, (4.0453 * T - 4.971) * Math.tan(chi) - 0.2155 * T + 2.4192);
  const t2 = thetaS * thetaS, t3 = t2 * thetaS;
  const xz = T * T * (0.00166 * t3 - 0.00375 * t2 + 0.00209 * thetaS) + T * (-0.02903 * t3 + 0.06377 * t2 - 0.03202 * thetaS + 0.00394) + (0.11693 * t3 - 0.21196 * t2 + 0.06052 * thetaS + 0.25886);
  const yz = T * T * (0.00275 * t3 - 0.0061 * t2 + 0.00317 * thetaS) + T * (-0.04214 * t3 + 0.0897 * t2 - 0.04153 * thetaS + 0.00516) + (0.15346 * t3 - 0.26756 * t2 + 0.0667 * thetaS + 0.26688);
  const cosS = Math.cos(thetaS);
  const nY = FY(1, thetaS, cosS), nx = Fx(1, thetaS, cosS), ny = Fy(1, thetaS, cosS);
  const overcastZenith = 0.4 + 9 * Math.max(0, Math.sin(altitude));
  const groundLux = sunIntensity * Math.max(0, Math.sin(altitude)) + 12 * daylight;
  const ground = groundLux * 0.16 / Math.PI;
  const horizon = [0, 0, 0];
  // Sunset band: low sun reddens the horizon on its side long after the direct beam is gone. Preetham has no such term.
  const dusk = smooth(-11, -3, degrees) * (1 - smooth(3, 14, degrees)) * (1 - overcast);
  const flat = Math.hypot(dir.x, dir.z) || 1;
  // Blue hour: once the sun is down, ozone filters what is left of the light to a deep blue.
  const blueHour = (1 - smooth(-7, -0.5, degrees)) * (1 - overcast) * 0.85;

  const sky = (x: number, y: number, z: number, out: Float32Array | number[]) => {
    const cosT = Math.max(y, 0.01);
    const cosG = Math.min(1, Math.max(-1, x * dir.x + y * dir.y + z * dir.z));
    const gamma = Math.acos(cosG);
    const Y = Math.max(0, Yz * FY(cosT, gamma, cosG) / nY) * daylight;
    const cx = xz * Fx(cosT, gamma, cosG) / nx, cy = Math.max(0.05, yz * Fy(cosT, gamma, cosG) / ny);
    const X = cx / cy * Y, Z = (1 - cx - cy) / cy * Y;
    const clearR = 3.2406 * X - 1.5372 * Y - 0.4986 * Z, clearG = -0.9689 * X + 1.8758 * Y + 0.0415 * Z, clearB = 0.0557 * X - 0.204 * Y + 1.057 * Z;
    const cloud = overcastZenith * (1 + 2 * cosT) / 3 * daylight;
    // City glow near the horizon at night.
    const glow = night * (0.000012 + 0.00009 * Math.exp(-cosT * 5));
    const toward = (x * dir.x + z * dir.z) / (flat * (Math.hypot(x, z) || 1)) * 0.5 + 0.5;
    const band = dusk * daylight * Yz * (0.25 + 1.9 * toward ** 3) * Math.exp(-cosT * 7);
    const base = Math.max(0, 0.2126 * clearR + 0.7152 * clearG + 0.0722 * clearB);
    const r = Math.max(0, clearR) * (1 - blueHour) + base * 0.5 * blueHour;
    const g = Math.max(0, clearG) * (1 - blueHour) + base * 0.95 * blueHour;
    const b = Math.max(0, clearB) * (1 - blueHour) + base * 2.9 * blueHour;
    // Preetham's clear sky is paler than a real or photographed one.
    const deep = env.weather === 'clear' ? 1 + 0.75 * Math.sqrt(cosT) : 1, grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out[0] = Math.max(0, grey + (r - grey) * deep) * (1 - overcast) + cloud * overcast + glow * 0.95 + band;
    out[1] = Math.max(0, grey + (g - grey) * deep) * (1 - overcast) + cloud * overcast * 1.01 + glow * 0.85 + band * 0.42;
    out[2] = Math.max(0, grey + (b - grey) * deep) * (1 - overcast) + cloud * overcast * 1.05 + glow * 1.05 + band * 0.12;
  };

  return {
    sunDirection: dir,
    altitude,
    lightDirection: useMoon ? moonDirection : dir,
    lightColor: useMoon ? new THREE.Color(0.62, 0.75, 1) : new THREE.Color(beam[0]! / peak, beam[1]! / peak, beam[2]! / peak),
    lightIntensity: useMoon ? moon : sunIntensity,
    night,
    skyIlluminance: daylight * (overcast * 8 + (1 - overcast) * (2 + 18 * Math.max(0, Math.sin(altitude)))),
    radiance(x, y, z, out) {
      if (y >= 0) { sky(x, y, z, out); return; }
      sky(x, 0.01, z, horizon);
      const k = Math.min(1, -y * 9);
      const g = ground + night * 0.00004;
      out[0] = horizon[0]! * (1 - k) + g * 0.98 * k;
      out[1] = horizon[1]! * (1 - k) + g * k;
      out[2] = horizon[2]! * (1 - k) + g * 0.95 * k;
    },
  };
}

/** Equirectangular sky shared by the live background, the reflections and the path tracer. */
/** `quick` computes every fourth point and blends between them, for while the time is being dragged. */
export function skyTexture(sky: SkyState, target?: THREE.DataTexture, width = 512, quick = false) {
  const height = width / 2;
  const texture = target ?? new THREE.DataTexture(new Float32Array(width * height * 4), width, height, THREE.RGBAFormat, THREE.FloatType);
  const data = texture.image.data as Float32Array;
  const rgb = [0, 0, 0];
  const step = quick ? 4 : 1;
  for (let j = 0; j < height; j += step) {
    const elevation = ((j + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(elevation), c = Math.cos(elevation);
    for (let i = 0; i < width; i += step) {
      // Matches three's equirectUv: u = atan2(z, x) / 2π + 0.5
      const phi = ((i + 0.5) / width - 0.5) * 2 * Math.PI;
      sky.radiance(Math.cos(phi) * c, y, Math.sin(phi) * c, rgb);
      const o = (j * width + i) * 4;
      data[o] = rgb[0]!; data[o + 1] = rgb[1]!; data[o + 2] = rgb[2]!; data[o + 3] = 1;
    }
  }
  if (quick) {
    for (let j = 0; j < height; j += step) for (let i = 0; i < width; i++) {
      const from = i - (i % step), t = (i % step) / step, a = (j * width + from) * 4, b = (j * width + ((from + step) % width)) * 4, o = (j * width + i) * 4;
      if (t) for (let k = 0; k < 4; k++) data[o + k] = data[a + k]! * (1 - t) + data[b + k]! * t;
    }
    for (let j = 0; j < height; j++) {
      const from = j - (j % step), t = (j % step) / step, a = from * width * 4, b = Math.min(from + step, height - step) * width * 4, o = j * width * 4;
      if (t) for (let k = 0; k < width * 4; k++) data[o + k] = data[a + k]! * (1 - t) + data[b + k]! * t;
    }
  }
  // three caches the cube map it makes from an equirect background and ignores later versions; disposing drops that cache.
  if (target) target.dispose();
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
