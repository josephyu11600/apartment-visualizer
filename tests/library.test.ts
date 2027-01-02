import { describe, expect, it } from 'vitest';
import demo from '../public/apartments/demo.json';
import type { Apartment } from '../src/apartment/schema';
import { parseApartment } from '../src/apartment/validate';
import { createItem, PARAMETRIC } from '../src/catalog';
import { adopt, entryFor, freeName, latestPlan, match, plansOf, put, type SavedPlan } from '../src/lib/library';
import { parseProject, serialiseProject, type ProjectData } from '../src/lib/persist';

const flat = parseApartment(demo).apartment!;
const other: Apartment = { ...flat, name: 'Loft' };
const project = (apartment: Apartment, time: number): ProjectData => ({
  apartment, items: [createItem(PARAMETRIC[0]!, [1, 0, 2], 0.5)], imported: [], env: { time, day: 40, weather: 'hazy', exposure: -1, lampsOn: false },
});
const layout = (id: string, apartment: Apartment, time = 9) => ({ id, name: id, savedAt: time, data: serialiseProject(project(apartment, time)) });
const plan = (id: string, apartmentId: string, savedAt: number, usedAt?: number): SavedPlan => ({ id, apartmentId, name: id, savedAt, usedAt, data: '' });

describe('layouts saved before there were apartments', () => {
  it('are filed under the apartment they show, untouched', async () => {
    const saved = project(flat, 20), old = [layout('a', flat), layout('b', other), { ...layout('c', flat, 20), data: serialiseProject(saved) }];
    const { apartments, plans, changed } = adopt({ plans: old }, [{ id: 'demo', apartment: flat.name }]);
    expect(changed).toBe(true);
    expect(apartments.map((a) => [a.name, a.sample])).toEqual([[flat.name, 'demo'], ['Loft', undefined]]);
    expect(plansOf({ apartments, plans }, apartments[0]!.id).map((p) => p.id)).toEqual(['a', 'c']);
    expect(plans.map((p) => p.data)).toEqual(old.map((l) => l.data));
    expect((await parseProject(plans[2]!.data)).project).toEqual(saved);
  });
  it('are filed only once', () => {
    const first = adopt({ plans: [layout('a', flat)] });
    expect(adopt(first)).toEqual({ apartments: first.apartments, plans: first.plans, changed: false });
  });
  it('do not stop the others when one is damaged', () => {
    const { plans } = adopt({ plans: [{ ...layout('bad', flat), data: '{' }, layout('good', flat)] });
    expect(plans.map((p) => p.id)).toEqual(['good']);
  });
});

describe('apartments', () => {
  it('are recognised when opened again, and told apart from another version', () => {
    const entry = entryFor(flat, []);
    expect(match([entry], parseApartment(JSON.parse(JSON.stringify(demo))).apartment!)).toEqual({ same: entry });
    const corrected = { ...flat, defaults: { ...flat.defaults, ceilingHeight: 3 } };
    expect(match([entry], corrected)).toEqual({ namesake: entry });
    expect(match([entry], other)).toEqual({ namesake: undefined });
    expect(entryFor(corrected, [entry.name]).name).toBe(`${flat.name} 2`);
  });
  it('open on the plan last used', () => {
    const plans = [plan('old', 'x', 1, 50), plan('edited', 'x', 20), plan('elsewhere', 'y', 99)];
    expect(latestPlan({ apartments: [], plans }, 'x')!.id).toBe('old');
    expect(latestPlan({ apartments: [], plans }, 'z')).toBeUndefined();
  });
});

it('keeps lists in order when an entry changes', () => {
  const all = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }];
  expect(put(all, { id: 'a', n: 3 })).toEqual([{ id: 'a', n: 3 }, { id: 'b', n: 2 }]);
  expect(put(all, { id: 'c', n: 4 }).map((e) => e.id)).toEqual(['a', 'b', 'c']);
});
it('never reuses a name', () => { expect(freeName('Den', ['Den', 'Den 2'])).toBe('Den 3'); });
