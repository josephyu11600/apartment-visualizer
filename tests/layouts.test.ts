import { describe, expect, it } from 'vitest';
import demo from '../public/apartments/demo.json';
import { parseApartment } from '../src/apartment/validate';
import { createItem, PARAMETRIC } from '../src/catalog';
import { deleteLayout, freeName, listLayouts, putLayout, type LayoutStore, type SavedLayout } from '../src/lib/layouts';
import { parseProject, type ProjectData } from '../src/lib/persist';

const memory = (): LayoutStore => { let all: SavedLayout[] = []; return { read: async () => all, change: async (edit) => { all = edit(all); } }; };
const project = (time: number): ProjectData => ({
  apartment: parseApartment(demo).apartment!, items: [createItem(PARAMETRIC[0]!, [1, 0, 2], 0.5)], imported: [],
  env: { time, day: 40, weather: 'hazy', exposure: -1, lampsOn: false },
});

describe('saved layouts', () => {
  it('opens again exactly as saved', async () => {
    const store = memory();
    const project19 = project(19);
    await putLayout({ name: ' Evening ' }, project19, store);
    const [saved] = await listLayouts(store);
    expect(saved!.name).toBe('Evening');
    expect((await parseProject(saved!.data)).project).toEqual(project19);
  });

  it('saves over the same layout, and deletes only the one asked for', async () => {
    const store = memory();
    const a = await putLayout({ name: 'A' }, project(8), store), b = await putLayout({ name: 'B' }, project(9), store);
    await putLayout({ id: a.id, name: 'A' }, project(10), store);
    expect(await listLayouts(store)).toHaveLength(2);
    await deleteLayout(b.id, store);
    const left = await listLayouts(store);
    expect(left.map((l) => l.id)).toEqual([a.id]);
    expect((await parseProject(left[0]!.data)).project!.env.time).toBe(10);
  });

  it('never reuses a name', () => { expect(freeName('Den', ['Den', 'Den 2'])).toBe('Den 3'); });
});
