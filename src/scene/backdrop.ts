import * as THREE from 'three';
import type { SkyState } from './sun.ts';

const ROWS = 64;

/** Display brightness for the light outdoors: noon reads as bright, a moonless night as nearly black. */
export function backdropLevel(klx: number) {
  const stops: Array<[lux: number, level: number]> = [[0.01, 0.007], [0.3, 0.014], [3, 0.05], [40, 0.17], [400, 0.5], [4000, 0.85], [40000, 1.15], [120000, 1.3]];
  const lux = THREE.MathUtils.clamp(klx * 1000, stops[0]![0], stops.at(-1)![0]);
  for (let i = 1; i < stops.length; i++) {
    const [l1, v1] = stops[i]!, [l0, v0] = stops[i - 1]!;
    if (lux <= l1) return v0 * (v1 / v0) ** (Math.log(lux / l0) / Math.log(l1 / l0));
  }
  return stops.at(-1)![1];
}

/** Linear display colours for the bottom and top of the dollhouse backdrop, taken from the sky itself. */
export function backdropColors(sky: SkyState) {
  const average = (y: number) => {
    const sum = [0, 0, 0], out = [0, 0, 0], c = Math.sqrt(1 - y * y);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 2 * Math.PI, x = Math.cos(a), z = Math.sin(a);
      sky.radiance(x * c, y, z * c, out);
      // Lean towards the sun's side, so sunsets colour the backdrop.
      const weight = 1 + 1.5 * Math.max(0, x * sky.sunDirection.x + z * sky.sunDirection.z);
      for (let k = 0; k < 3; k++) sum[k]! += out[k]! * weight;
    }
    return sum;
  };
  const level = backdropLevel(sky.lightIntensity * Math.max(0, sky.lightDirection.y) + sky.skyIlluminance);
  const toColor = (rgb: number[], brightness: number) => {
    const luminance = 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
    // A backdrop must not compete with the room: keep the hue, soften the saturation.
    const [r, g, b] = rgb.map((v) => THREE.MathUtils.lerp(1, v / Math.max(luminance, 1e-9), 0.85) * brightness) as [number, number, number];
    return new THREE.Color(r, g, b);
  };
  return { bottom: toColor(average(0.04), level * 0.92), top: toColor(average(0.5), level) };
}

/** Screen-space gradient that looks the same at any exposure and white balance. */
export class Backdrop {
  readonly texture = new THREE.DataTexture(new Float32Array(ROWS * 4), 1, ROWS, THREE.RGBAFormat, THREE.FloatType);
  readonly middle = new THREE.Color();
  private sky: SkyState | null = null;
  private colors = { bottom: new THREE.Color(), top: new THREE.Color() };
  private balance = new THREE.Vector3();

  constructor() {
    this.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
  }

  update(sky: SkyState, balance: THREE.Vector3) {
    if (sky === this.sky && balance.distanceToSquared(this.balance) < 1e-6) return;
    if (sky !== this.sky) this.colors = backdropColors(sky);
    this.sky = sky;
    this.balance.copy(balance);
    const { bottom, top } = this.colors;
    const data = this.texture.image.data as Float32Array;
    for (let i = 0; i < ROWS; i++) {
      const t = i / (ROWS - 1), k = t * t * (3 - 2 * t);
      data[i * 4] = THREE.MathUtils.lerp(bottom.r, top.r, k) / balance.x;
      data[i * 4 + 1] = THREE.MathUtils.lerp(bottom.g, top.g, k) / balance.y;
      data[i * 4 + 2] = THREE.MathUtils.lerp(bottom.b, top.b, k) / balance.z;
      data[i * 4 + 3] = 1;
    }
    this.middle.copy(bottom).lerp(top, 0.5);
    this.texture.needsUpdate = true;
  }
}
