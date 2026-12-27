import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FLOOR_MATERIALS, SURFACE_MATERIALS } from '../src/apartment/schema';
import { AVERAGES } from '../src/materials/averages';
import { generateMaps, srgbToLinear, type PatternKind } from '../src/materials/generate';
import { createMaterialLibrary, getLibrary } from '../src/materials/library';
import type { TextureQueue } from '../src/materials/queue';

const N = 256;
const KINDS: PatternKind[] = [
  'oak', 'light-oak', 'walnut', 'herringbone-oak', 'concrete', 'tile-white', 'tile-grey', 'tile-hex', 'marble', 'carpet',
  'brick', 'paint', 'fabric', 'leather', 'steel', 'brass', 'wood-oak', 'wood-walnut', 'wood-white', 'wood-black', 'rug',
];

/** mean |difference| between line i and the next one (wrapping), per column or row */
function step(data: Uint8Array, i: number, columns: boolean): number {
  let sum = 0;
  for (let k = 0; k < N; k++) {
    const next = (i + 1) % N;
    const a = (columns ? k * N + i : i * N + k) * 4;
    const b = (columns ? k * N + next : next * N + k) * 4;
    for (let c = 0; c < 3; c++) sum += Math.abs(data[a + c] - data[b + c]);
  }
  return sum / (N * 3);
}

function linearMean(t: THREE.DataTexture): number[] {
  const d = t.image.data as Uint8Array;
  const mean = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) mean[c] += srgbToLinear(d[i + c]);
  return mean.map((v) => v / (d.length / 4));
}

describe('generated maps', () => {
  it.each(KINDS)('%s tiles without a seam', (kind) => {
    const m = generateMaps(kind, N);
    for (const data of [m.albedo, m.normal, m.orm]) {
      if (!data) continue;
      for (const columns of [true, false]) {
        // the wrap step must be no rougher than the roughest step inside the texture
        const inside = Math.max(...Array.from({ length: N - 1 }, (_, i) => step(data, i, columns)));
        expect(step(data, N - 1, columns)).toBeLessThanOrEqual(inside * 1.1 + 1);
      }
    }
  });

  it('is deterministic', () => {
    for (const kind of ['oak', 'leather'] as const) {
      const a = generateMaps(kind, 128);
      const b = generateMaps(kind, 128);
      expect(Buffer.from(a.albedo!).equals(Buffer.from(b.albedo!))).toBe(true);
      expect(Buffer.from(a.normal).equals(Buffer.from(b.normal))).toBe(true);
    }
  });
});

describe('material library', () => {
  const lib = createMaterialLibrary({ size: 128 });

  it('covers every schema material with one texture format', () => {
    const all = [...FLOOR_MATERIALS.map((k) => lib.floor(k)), ...SURFACE_MATERIALS.map((k) => lib.surface(k))];
    for (const m of all) {
      for (const t of [m.map, m.normalMap, m.roughnessMap] as (THREE.DataTexture | null)[]) {
        if (!t) continue;
        expect(t.format).toBe(THREE.RGBAFormat);
        expect(t.type).toBe(THREE.UnsignedByteType);
        expect(t.wrapS).toBe(THREE.RepeatWrapping);
        expect(t.generateMipmaps).toBe(true);
      }
    }
    expect(lib.surface('glass').userData.glass).toBe(true);
  });

  it('repeats over the real size, with floors at twice the resolution', () => {
    const oak = lib.floor('oak');
    for (const t of [oak.map!, oak.normalMap!, oak.roughnessMap!]) {
      expect(t.repeat.x).toBeCloseTo(1 / 3.6);
      expect(t.repeat.y).toBeCloseTo(1 / 2.4);
      expect((t as THREE.DataTexture).image.width).toBe(256);
    }
    expect(lib.floor('tile-white').map!.repeat.x).toBeCloseTo(1 / 1.2);
    expect((lib.surface('brick').map as THREE.DataTexture).image.width).toBe(128);
  });

  it('tints so the average matches the requested colour', () => {
    for (const color of ['#7a8f6a', '#b08a5e', '#303030']) {
      const want = new THREE.Color(color);
      for (const m of [lib.floor('oak', color), lib.fabric(color), lib.surface('brick', color)]) {
        const got = linearMean(m.map as THREE.DataTexture);
        [want.r, want.g, want.b].forEach((v, c) => expect(Math.abs(got[c] - v)).toBeLessThan(v * 0.05 + 0.004));
      }
    }
  });

  it('caches by kind and colour', () => {
    expect(lib.floor('oak')).toBe(lib.floor('oak'));
    expect(lib.floor('oak', '#888888')).not.toBe(lib.floor('oak'));
    expect(lib.floor('oak', '#888888').normalMap).toBe(lib.floor('oak').normalMap);
    expect(lib.metalFinish('brass')).toBe(lib.metalFinish('brass'));
    expect(lib.surface('metal')).toBe(lib.metalFinish('steel'));
    expect(getLibrary()).toBe(getLibrary());
  });

  it('keeps paint below 0.9 reflectance', () => {
    expect(lib.surface('paint', '#ffffff').color.r).toBeLessThanOrEqual(0.9001);
  });
});

describe('stand-in colours', () => {
  it.each(KINDS)('%s averages to its stand-in, so nothing shifts when the texture arrives', (kind) => {
    const m = generateMaps(kind, N), { albedo, roughness } = AVERAGES[kind], n = N * N;
    let rough = 0;
    for (let i = 0; i < n; i++) rough += m.orm[i * 4 + 1] / 255 / n;
    expect(rough).toBeCloseTo(roughness, 1);
    expect(!!m.albedo).toBe(!!albedo);
    if (m.albedo && albedo) albedo.forEach((want, c) => {
      let got = 0;
      for (let i = 0; i < n; i++) got += srgbToLinear(m.albedo![i * 4 + c]) / n;
      expect(Math.abs(got - want)).toBeLessThan(0.01);
    });
  });
});

it('draws nothing on the calling thread when there is a queue', () => {
  const asked: unknown[] = [];
  const lib = createMaterialLibrary({ queue: { draw: (request: unknown) => asked.push(request) } as unknown as TextureQueue });
  const m = lib.floor('oak', '#888888');
  for (const t of [m.map, m.normalMap, m.roughnessMap] as THREE.DataTexture[]) expect(t.image.width).toBe(1);
  expect(asked).toHaveLength(2);
});
