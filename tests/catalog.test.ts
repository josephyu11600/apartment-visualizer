import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

// FileLoader reports progress with this browser global
vi.stubGlobal('ProgressEvent', class extends Event {});
const stored = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  get: async (k: string) => stored.get(k),
  set: async (k: string, v: unknown) => void stored.set(k, v),
}));

import { guessUnit, importModel, loadImported, visibleBounds } from '../src/catalog/import';
import { ALL_CATEGORIES, createItem, getAsset, itemObject, PARAMETRIC } from '../src/catalog/index';
import { kelvinToRGB } from '../src/catalog/kelvin';
import { ikeaProvider } from '../src/catalog/provider';
import type { Dims, ParametricAsset } from '../src/catalog/types';

function check(asset: ParametricAsset, scale: number) {
  const dims = asset.dims.map((v) => v * scale) as Dims;
  const group = asset.build({ dims, lit: true, temperature: 2700 });
  let triangles = 0;
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const name of ['position', 'normal', 'uv']) {
      const a = mesh.geometry.getAttribute(name);
      expect((a.array as Float32Array).every(Number.isFinite), `${asset.id} ${name}`).toBe(true);
    }
    triangles += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
    expect((mesh.material as THREE.MeshStandardMaterial).isMeshStandardMaterial).toBe(true);
    expect(mesh.castShadow).toBe(!mesh.userData.emitter);
  });
  expect(triangles, asset.id).toBeLessThan(60_000);
  const box = visibleBounds(group);
  const [w, h, d] = dims;
  const [y0, y1] = asset.mount === 'ceiling' ? [-h, 0] : asset.mount === 'wall' ? [-h / 2, h / 2] : [0, h];
  const [z0, z1] = asset.mount === 'wall' ? [0, d] : [-d / 2, d / 2];
  const got = [...box.min.toArray(), ...box.max.toArray()];
  const want = [-w / 2, y0, z0, w / 2, y1, z1];
  const off = got.map((v, i) => +(v - want[i]).toFixed(4));
  expect(off.every((v) => Math.abs(v) <= 0.01), `${asset.id} ×${scale} off by ${off}`).toBe(true);
}

describe('parametric catalogue', () => {
  it('has about 30 uniquely named assets', () => {
    expect(PARAMETRIC.length).toBeGreaterThanOrEqual(30);
    expect(new Set(PARAMETRIC.map((a) => a.id)).size).toBe(PARAMETRIC.length);
    for (const a of PARAMETRIC) expect(ALL_CATEGORIES).toContain(a.category);
  });
  for (const asset of PARAMETRIC) {
    it(`${asset.id} fills its dims`, () => [1, 1.3, 0.8].forEach((s) => check(asset, s)));
  }
  it('lamps have sensible specs and a glowing mesh only when lit', () => {
    for (const a of PARAMETRIC.filter((x) => x.light)) {
      expect(a.light!.lumens).toBeGreaterThanOrEqual(400);
      expect(a.light!.lumens).toBeLessThanOrEqual(1100);
      const emitters = a.build({ dims: a.dims, lit: true }).children.filter((c) => c.userData.emitter) as THREE.Mesh[];
      expect(emitters.length, a.id).toBeGreaterThan(0);
      expect(emitters.every((m) => (m.material as THREE.MeshStandardMaterial).emissiveIntensity >= 2)).toBe(true);
    }
  });
  it('creates items with defaults', async () => {
    const lamp = getAsset('floor-lamp')!;
    const item = createItem(lamp, [1, 0, 2], 0.5);
    expect(item.light).toEqual({ on: true, lumens: 800, temperature: 2700 });
    expect((await itemObject(lamp, item)).children.length).toBeGreaterThan(0);
    expect(getAsset('nope')).toBeUndefined();
  });
});

describe('kelvin', () => {
  it('is warm at 2700, neutral near 6500', () => {
    const warm = kelvinToRGB(2700);
    expect(warm[0]).toBe(1);
    expect(warm[1]).toBeGreaterThan(warm[2]);
    expect(warm[2]).toBeLessThan(0.3);
    for (const v of kelvinToRGB(6500)) expect(v).toBeGreaterThan(0.9);
    expect(kelvinToRGB(12000)[2]).toBe(1);
  });
});

describe('product links', () => {
  it('parses a pasted product url', () => {
    const url = 'https://www.ikea.com/us/en/p/billy-bookcase-white-00263850/';
    expect(ikeaProvider.matches(url)).toBe(true);
    expect(ikeaProvider.describe(url)).toEqual({ articleNumber: '00263850', name: 'Billy Bookcase White' });
    expect(ikeaProvider.describe('ikea.com/gb/en/p/some-sofa-s59440569/?x=1').articleNumber).toBe('59440569');
    expect(ikeaProvider.matches('https://example.com/us/en/p/x-00263850/')).toBe(false);
    expect(ikeaProvider.matches('https://notikea.com/p/x-00263850/')).toBe(false);
    expect(ikeaProvider.matches('not a url')).toBe(false);
  });
});

describe('import', () => {
  it('guesses units', () => {
    expect(guessUnit([2.2, 0.8, 0.9]).unit).toBe('m');
    expect(guessUnit([220, 80, 90]).unit).toBe('cm');
    expect(guessUnit([2200, 800, 900]).unit).toBe('mm');
    expect(guessUnit([45, 82, 52]).unit).toBe('cm');
    expect(guessUnit([220, 80, 90]).suggestedDims[0]).toBeCloseTo(2.2);
  });

  /** One triangle, 100×50 units, as a self-contained .gltf. */
  const gltf = (uri?: string) => {
    const data = Buffer.from(new Float32Array([0, 0, 0, 100, 0, 0, 0, 50, 20]).buffer).toString('base64');
    return JSON.stringify({
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [100, 50, 20] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [{ byteLength: 36, uri: uri ?? `data:application/octet-stream;base64,${data}` }],
    });
  };

  it('imports, stores and normalises', async () => {
    const result = await importModel(new File([gltf()], 'shelf.gltf'));
    expect(result.unitGuess).toBe('cm');
    expect(result.rawSize).toEqual([100, 50, 20]);
    const group = await loadImported({ ...result.asset, dims: [2, 0.5, 0.2] });
    const box = visibleBounds(group);
    expect(box.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3))).toEqual([2, 0.5, 0.2]);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.getCenter(new THREE.Vector3()).x).toBeCloseTo(0);
  });

  it('rejects bad files', async () => {
    await expect(importModel(new File(['hi'], 'a.obj'))).rejects.toThrow(/glb/);
    await expect(importModel(new File(['hello'], 'a.glb'))).rejects.toThrow(/not a GLB/);
    await expect(importModel(new File([gltf('a.bin')], 'a.gltf'))).rejects.toThrow(/separate files/);
    await expect(importModel(new File([JSON.stringify({ asset: { version: '2.0' }, scenes: [{}], scene: 0 })], 'a.gltf'))).rejects.toThrow(/no visible/);
    const big = new File(['x'], 'b.glb');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    await expect(importModel(big)).rejects.toThrow(/100 MB/);
  });
});
