/**
 * What is kept in this browser: apartments, and for each any number of plans (ways to furnish it). A plan is a whole project, so each
 * can be read by itself; its apartment's own entry decides on the walls. Imported model files stay in the shared model store.
 */
import { get, update } from 'idb-keyval';
import type { Apartment } from '../apartment/schema';
import { parseApartment } from '../apartment/validate';

export interface SavedApartment {
  id: string;
  name: string;
  /** The apartment file. */
  data: string;
  /** Which bundled sample it came from. */
  sample?: string;
}

export interface SavedPlan {
  id: string;
  apartmentId: string;
  name: string;
  savedAt: number;
  /** When it was last opened. */
  usedAt?: number;
  /** Small picture as a data URL. */
  picture?: string;
  data: string;
}

export interface Library { apartments: SavedApartment[]; plans: SavedPlan[] }

export interface LibraryStore {
  read(): Promise<{ apartments?: SavedApartment[]; plans?: Array<Omit<SavedPlan, 'apartmentId'> & { apartmentId?: string }> }>;
  apartments(edit: (all: SavedApartment[]) => SavedApartment[]): Promise<void>;
  plans(edit: (all: SavedPlan[]) => SavedPlan[]): Promise<void>;
}

const APARTMENTS = 'apartment-visualizer:apartments';
/** Plans used to be called layouts, and did not say which apartment they belong to. */
const PLANS = 'apartment-visualizer:layouts';
export const browserStore: LibraryStore = {
  read: async () => ({ apartments: await get(APARTMENTS), plans: await get(PLANS) }),
  // One transaction each, so two open tabs can't lose each other's entries.
  apartments: (edit) => update<SavedApartment[]>(APARTMENTS, (all) => edit(all ?? [])),
  plans: (edit) => update<SavedPlan[]>(PLANS, (all) => edit(all ?? [])),
};

export const newKey = () => crypto.randomUUID();
/** Replaces the entry with this id where it stands, or adds it at the end: lists never reorder by themselves. */
export const put = <T extends { id: string }>(all: T[], entry: T) => (all.some((e) => e.id === entry.id) ? all.map((e) => (e.id === entry.id ? entry : e)) : [...all, entry]);

/** "Evening party 2" when "Evening party" is taken. */
export function freeName(base: string, taken: string[]) {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}

const apartmentText = (apartment: Apartment) => JSON.stringify(apartment);

/** The entry that is this very apartment, and else one of the same name that differs, such as an earlier version. */
export function match(apartments: SavedApartment[], apartment: Apartment): { same?: SavedApartment; namesake?: SavedApartment } {
  const text = apartmentText(apartment), same = apartments.find((a) => a.data === text);
  return same ? { same } : { namesake: apartments.find((a) => a.name === apartment.name) };
}

export const entryFor = (apartment: Apartment, taken: string[], sample?: string): SavedApartment =>
  ({ id: newKey(), name: freeName(apartment.name, taken), data: apartmentText(apartment), ...(sample ? { sample } : {}) });

/** Files layouts saved before there were apartments under the apartment each one contains. */
export function adopt({ apartments = [], plans = [] }: Awaited<ReturnType<LibraryStore['read']>>, samples: { id: string; apartment: string }[] = []): Library & { changed: boolean } {
  const known = [...apartments];
  let changed = false;
  const filed = plans.flatMap((plan): SavedPlan[] => {
    if (plan.apartmentId) return [plan as SavedPlan];
    let apartment: Apartment | undefined;
    try { apartment = parseApartment((JSON.parse(plan.data) as { apartment?: unknown }).apartment).apartment; } catch { /* Left alone: see below. */ }
    // Unreadable ones stay in the store, but can't be listed.
    if (!apartment) return [];
    let home = match(known, apartment).same;
    if (!home) known.push((home = entryFor(apartment, known.map((a) => a.name), samples.find((s) => s.apartment === apartment.name && !known.some((a) => a.sample === s.id))?.id)));
    changed = true;
    return [{ ...plan, apartmentId: home.id }];
  });
  return { apartments: known, plans: filed, changed };
}

export const plansOf = (library: Library, apartmentId: string | null) => library.plans.filter((p) => p.apartmentId === apartmentId);
/** The plan to show when an apartment is opened: the one last worked on. */
export const latestPlan = (library: Library, apartmentId: string) =>
  plansOf(library, apartmentId).reduce<SavedPlan | undefined>((best, p) => (!best || (p.usedAt ?? p.savedAt) > (best.usedAt ?? best.savedAt) ? p : best), undefined);
