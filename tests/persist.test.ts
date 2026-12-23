import { describe, expect, it } from 'vitest';
import demo from '../public/apartments/demo.json';
import { parseApartment } from '../src/apartment/validate';
import { createItem, PARAMETRIC } from '../src/catalog';
import type { ImportedAsset } from '../src/catalog/types';
import { exportProject, parseProject, serialiseProject, type BlobStore, type ProjectData } from '../src/lib/persist';

const memory = (entries: [string, Blob][] = []) => {
  const map = new Map(entries);
  const store: BlobStore = { get: async (k) => map.get(k), put: async (k, b) => void map.set(k, b) };
  return { map, store };
};

const model: ImportedAsset = {
  id: 'imported-1', name: 'Stool', category: 'Imported', mount: 'floor', dims: [0.4, 0.5, 0.4],
  source: 'imported', blobKey: 'model:1', rawSize: [40, 50, 40], product: { provider: 'ikea', articleNumber: '12345678' },
};

const data: ProjectData = {
  apartment: parseApartment(demo).apartment!,
  items: [createItem(PARAMETRIC[0]!, [1, 0, 2], 0.5), createItem(model, [2, 0, 2])],
  imported: [model],
  env: { time: 18.25, day: 40, weather: 'hazy', exposure: -1, lampsOn: false },
};

describe('project files', () => {
  it('round trips, including embedded model files', async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
    const { json, warnings } = await exportProject(data, memory([['model:1', new Blob([bytes], { type: 'model/gltf-binary' })]]).store);
    expect(warnings).toEqual([]);
    const target = memory();
    const parsed = await parseProject(json, target.store);
    expect(parsed.errors).toEqual([]);
    expect(parsed.project).toEqual(data);
    expect(new Uint8Array(await target.map.get('model:1')!.arrayBuffer())).toEqual(bytes);
  });

  it('leaves out models over the limit and says so', async () => {
    const { json, warnings } = await exportProject(data, memory([['model:1', new Blob(['0123456789'])]]).store, 5);
    expect(warnings.join()).toMatch(/not included/);
    expect(JSON.parse(json).models).toBeUndefined();
    const parsed = await parseProject(json, memory().store);
    expect(parsed.warnings.join()).toMatch(/Import its \.glb file again/);
  });

  it('drops items with a missing asset or bad values, with a warning', async () => {
    const items = [data.items[0]!, { ...data.items[0]!, id: 'b', assetId: 'gone' }, { ...data.items[0]!, id: 'c', dims: [0, 1, 1] }];
    const parsed = await parseProject(serialiseProject({ ...data, items: items as ProjectData['items'], imported: [] }), memory().store);
    expect(parsed.project!.items).toEqual([data.items[0]]);
    expect(parsed.warnings.filter((w) => /left out/.test(w))).toHaveLength(2);
  });

  it.each([
    ['not JSON', '{"format":'],
    ['another format', JSON.stringify(demo)],
    ['a newer version', JSON.stringify({ format: 'apartment-visualizer-project', version: 2 })],
    ['a broken apartment', JSON.stringify({ format: 'apartment-visualizer-project', version: 1, apartment: { name: 'x' } })],
  ])('rejects %s', async (_, text) => {
    const parsed = await parseProject(text, memory().store);
    expect(parsed.project).toBeUndefined();
    expect(parsed.errors.length).toBeGreaterThan(0);
  });
});
