import { create } from 'zustand';
import type { Apartment } from './apartment/schema';
import type { ImportedAsset, PlacedItem } from './catalog/types';

export type CameraMode = 'orbit' | 'walk' | 'plan';
export type RenderMode = 'live' | 'photo';
export type Weather = 'clear' | 'hazy' | 'overcast';

export interface Environment {
  /** Local clock time in hours, 0–24. */
  time: number;
  /** Day of year, 1–365. */
  day: number;
  weather: Weather;
  /** Exposure compensation in stops, on top of auto exposure. */
  exposure: number;
  /** Turns every lamp on/off without losing its own setting. */
  lampsOn: boolean;
}

interface Snapshot { items: PlacedItem[] }

export interface State {
  apartment: Apartment | null;
  items: PlacedItem[];
  imported: ImportedAsset[];
  selectedId: string | null;
  cameraMode: CameraMode;
  renderMode: RenderMode;
  viewpointId: string | null;
  /** Bumped on every viewpoint request so the same one can be re-selected. */
  viewpointNonce: number;
  env: Environment;
  snap: boolean;
  /** Everything stays put: clicks and drags on furniture navigate instead of editing. */
  furnitureLocked: boolean;
  showMeasurements: boolean;
  /** Asset being dragged in from the catalogue. */
  draggingAssetId: string | null;
  /** True while an item is moved in the scene; expensive lighting waits for this to clear. */
  interacting: boolean;
  /** `clean` counts finished noise-removal passes; the image is presentable from the first one. */
  photo: { samples: number; target: number; clean: number };
  past: Snapshot[];
  future: Snapshot[];

  loadApartment(apartment: Apartment, items?: PlacedItem[]): void;
  addItem(item: PlacedItem): void;
  /** `commit: false` for in-between drag frames: call beginEdit() once first so undo gets one step. */
  updateItem(id: string, patch: Partial<PlacedItem>, options?: { commit?: boolean }): void;
  beginEdit(): void;
  removeItem(id: string): void;
  duplicateItem(id: string): void;
  select(id: string | null): void;
  addImported(asset: ImportedAsset): void;
  removeImported(id: string): void;
  goTo(viewpointId: string): void;
  setEnv(patch: Partial<Environment>): void;
  set(patch: Partial<Pick<State, 'cameraMode' | 'renderMode' | 'snap' | 'furnitureLocked' | 'showMeasurements' | 'draggingAssetId' | 'interacting' | 'photo' | 'imported'>>): void;
  undo(): void;
  redo(): void;
}

const HISTORY = 100;
export const newId = () => crypto.randomUUID().slice(0, 8);

export const useStore = create<State>()((set, get) => {
  const checkpoint = () => ({ past: [...get().past, { items: get().items }].slice(-HISTORY), future: [] });
  return {
    apartment: null,
    items: [],
    imported: [],
    selectedId: null,
    cameraMode: 'orbit',
    renderMode: 'live',
    viewpointId: null,
    viewpointNonce: 0,
    env: { time: 15, day: 172, weather: 'clear', exposure: 0, lampsOn: true },
    snap: true,
    furnitureLocked: false,
    showMeasurements: false,
    draggingAssetId: null,
    interacting: false,
    photo: { samples: 0, target: 600, clean: 0 },
    past: [],
    future: [],

    loadApartment: (apartment, items = []) =>
      set({ apartment, items, selectedId: null, viewpointId: null, past: [], future: [], renderMode: 'live' }),
    addItem: (item) => set({ ...checkpoint(), items: [...get().items, item], selectedId: item.id }),
    updateItem: (id, patch, { commit = true } = {}) =>
      set({ ...(commit ? checkpoint() : {}), items: get().items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }),
    beginEdit: () => set(checkpoint()),
    removeItem: (id) =>
      set({ ...checkpoint(), items: get().items.filter((i) => i.id !== id), selectedId: get().selectedId === id ? null : get().selectedId }),
    duplicateItem: (id) => {
      const item = get().items.find((i) => i.id === id);
      if (!item) return;
      const [x, y, z] = item.position;
      get().addItem({ ...item, id: newId(), position: [x + 0.3, y, z + 0.3], locked: false });
    },
    select: (selectedId) => set({ selectedId }),
    addImported: (asset) => set({ imported: [...get().imported.filter((a) => a.id !== asset.id), asset] }),
    removeImported: (id) =>
      set({ ...checkpoint(), imported: get().imported.filter((a) => a.id !== id), items: get().items.filter((i) => i.assetId !== id), selectedId: null }),
    goTo: (viewpointId) => set({ viewpointId, viewpointNonce: get().viewpointNonce + 1 }),
    setEnv: (patch) => set({ env: { ...get().env, ...patch } }),
    set: (patch) => set(patch),
    undo: () => {
      const { past, future, items } = get();
      const last = past.at(-1);
      if (last) set({ items: last.items, past: past.slice(0, -1), future: [{ items }, ...future], selectedId: null });
    },
    redo: () => {
      const { past, future, items } = get();
      const next = future[0];
      if (next) set({ items: next.items, future: future.slice(1), past: [...past, { items }], selectedId: null });
    },
  };
});
if (import.meta.env?.DEV && typeof window !== 'undefined') Object.assign(window, { useStore });
