/** Named layouts kept in this browser. Each is a whole project; imported model files stay in the shared model store. */
import { get, update } from 'idb-keyval';
import { serialiseProject, type ProjectData } from './persist';

export interface SavedLayout {
  id: string;
  name: string;
  savedAt: number;
  /** Small picture as a data URL. */
  picture?: string;
  data: string;
}

export interface LayoutStore {
  read(): Promise<SavedLayout[]>;
  change(edit: (layouts: SavedLayout[]) => SavedLayout[]): Promise<void>;
}

const KEY = 'apartment-visualizer:layouts';
const indexedDb: LayoutStore = {
  read: async () => (await get<SavedLayout[]>(KEY)) ?? [],
  // One transaction, so two open tabs can't lose each other's layouts.
  change: (edit) => update<SavedLayout[]>(KEY, (layouts) => edit(layouts ?? [])),
};

/** Newest first. */
export const listLayouts = async (store = indexedDb) => (await store.read()).toSorted((a, b) => b.savedAt - a.savedAt);

/** Saves over the layout with this id, or as a new one. */
export async function putLayout(layout: { id?: string; name: string; picture?: string }, project: ProjectData, store = indexedDb): Promise<SavedLayout> {
  const saved: SavedLayout = { id: layout.id ?? crypto.randomUUID(), name: layout.name.trim() || project.apartment.name, savedAt: Date.now(), picture: layout.picture, data: serialiseProject(project) };
  await store.change((all) => [...all.filter((l) => l.id !== saved.id), saved]);
  return saved;
}

export const deleteLayout = (id: string, store = indexedDb) => store.change((all) => all.filter((l) => l.id !== id));

/** "Evening party 2" when "Evening party" is taken. */
export function freeName(base: string, taken: string[]) {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}
