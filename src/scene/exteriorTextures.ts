import * as THREE from 'three';
import { textureQueue } from '../materials/queue';
import { facadePixels, random, type FacadeStyle } from './facadePixels';

export { BAYS, FACADE_STYLES, facadePixels, random, STOREYS, type FacadeStyle } from './facadePixels';

function texture(data: Uint8Array, width: number, height: number, srgb: boolean) {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** sRGB, averaged in linear light. */
const AVERAGE: Record<FacadeStyle, [number, number, number]> = { grid: [194, 194, 192], bands: [171, 173, 174], fins: [154, 157, 158], punched: [205, 205, 204] };

/** Facades start as their average colours and are drawn in the background; without workers they are drawn on the spot. */
export function facadeMaps(style: FacadeStyle) {
  if (textureQueue) {
    const flat = (r: number, g: number, b: number, srgb: boolean) => texture(new Uint8Array([r, g, b, 255]), 1, 1, srgb);
    const maps = { map: flat(...AVERAGE[style], true), roughnessMap: flat(0, 150, 0, false), normalMap: flat(128, 128, 255, false), emissiveMap: flat(0, 0, 0, true) };
    textureQueue.draw({ facade: style }, { albedo: maps.map, orm: maps.roughnessMap, normal: maps.normalMap, glow: maps.emissiveMap });
    return maps;
  }
  const { width, height, albedo, rough, normal, glow } = facadePixels(style);
  return {
    map: texture(albedo, width, height, true),
    roughnessMap: texture(rough, width, height, false),
    normalMap: texture(normal, width, height, false),
    emissiveMap: texture(glow, width, height, true),
  };
}

/** Wind ripples: whole-number wave vectors so the tile repeats without a seam. */
export function rippleMap(size = 256) {
  const rnd = random(5), data = new Uint8Array(size * size * 4);
  const waves = Array.from({ length: 9 }, () => ({ kx: Math.round((rnd() - 0.3) * 14) || 3, ky: Math.round((rnd() - 0.5) * 22) || 5, p: rnd() * 6.283, a: 0.4 + rnd() }));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) {
      const c = Math.cos((6.283 * (w.kx * x + w.ky * y)) / size + w.p) * w.a / Math.hypot(w.kx, w.ky);
      dx += c * w.kx * 0.045; dy += c * w.ky * 0.045;
    }
    const n = Math.hypot(dx, dy, 1);
    data.set([(dx / n) * 127.5 + 127.5, (dy / n) * 127.5 + 127.5, (1 / n) * 127.5 + 127.5, 255], (y * size + x) * 4);
  }
  return texture(data, size, size, false);
}

/** Neutral lettering on the building's own wall colour. Canvas rows are flipped so row 0 is the bottom. */
export function signMaps(text: string, color: string, wall: string) {
  const width = 1024, height = 128;
  const draw = (background: string, ink: string) => {
    let pixels = new Uint8Array(width * height * 4);
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const c = canvas.getContext('2d', { willReadFrequently: true })!;
      c.fillStyle = background; c.fillRect(0, 0, width, height);
      c.fillStyle = ink; c.font = '700 92px "Helvetica Neue", Arial, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, width / 2, height / 2 + 4, width - 40);
      const source = c.getImageData(0, 0, width, height).data;
      for (let y = 0; y < height; y++) pixels.set(source.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    }
    const t = texture(pixels, width, height, true);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  return { map: draw(wall, color), emissiveMap: draw('#000000', '#cfe6ff') };
}
