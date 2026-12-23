import type * as THREE from 'three';
import { loadImported } from './import';
import { PARAMETRIC } from './parametric';
import type { Asset, Category, ImportedAsset, PlacedItem } from './types';

export { PARAMETRIC } from './parametric';
export { importModel, loadImported, guessUnit, type ImportOptions, type ImportResult, type Unit } from './import';
export { kelvinToRGB } from './kelvin';
export { applyTilt, isTilted, normaliseTilt, orientedDims, seatOffset, tiltQuaternion, tipped, transformPoint, type Tilt, type TiltAxis } from './orientation';
export { ikeaProvider, PROVIDERS, providerFor, type ProductProvider } from './provider';

export const ALL_CATEGORIES: Category[] = ['Seating', 'Tables', 'Storage', 'Beds', 'Lighting', 'Decor', 'Imported'];

const byId = new Map(PARAMETRIC.map((a) => [a.id, a]));

export function getAsset(id: string, imported: ImportedAsset[] = []): Asset | undefined {
  return byId.get(id) ?? imported.find((a) => a.id === id);
}

export function createItem(asset: Asset, position: [number, number, number], rotation = 0): PlacedItem {
  const item: PlacedItem = {
    id: crypto.randomUUID().slice(0, 8),
    assetId: asset.id,
    position: [...position],
    rotation,
    dims: [...asset.dims],
  };
  if (asset.source === 'parametric' && asset.colors) item.color = asset.colors[0];
  if (asset.light) item.light = { on: true, lumens: asset.light.lumens, temperature: asset.light.temperature };
  return item;
}

/** The item's model in asset space (not positioned or rotated). Parametric assets return synchronously. */
export function itemObject(asset: Asset, item: PlacedItem): THREE.Group | Promise<THREE.Group> {
  if (asset.source === 'imported') return loadImported({ ...asset, dims: item.dims });
  return asset.build({ dims: item.dims, color: item.color, lit: item.light?.on, temperature: item.light?.temperature });
}
