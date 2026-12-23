/** Tipping the selected item from the panel and the keyboard. */
import { getAsset, tipped, type Tilt, type TiltAxis } from '../catalog';
import type { PlacedItem } from '../catalog/types';
import { retilt, toObstacle } from '../scene/placement';
import { useStore } from '../store';

function apply(id: string, next: (item: PlacedItem, wall: boolean) => { rotation: number; tilt?: Tilt }, commit: boolean) {
  const { apartment, items, imported, updateItem } = useStore.getState();
  const item = items.find((i) => i.id === id);
  const asset = item && getAsset(item.assetId, imported);
  if (!apartment || !item || !asset || item.locked) return;
  const others = items.flatMap((other) => {
    const a = other.id === id ? undefined : getAsset(other.assetId, imported);
    return a ? [toObstacle(other, a)] : [];
  });
  const { valid: _, ...patch } = retilt(apartment, asset, item, next(item, asset.mount === 'wall'), others);
  updateItem(id, patch, { commit });
}

/** A further turn forward/back ('x') or sideways ('z'). */
export const tipBy = (id: string, axis: TiltAxis, angle: number) =>
  apply(id, (item, wall) => tipped(item.rotation, item.tilt, axis, angle, wall), true);

export const setTilt = (id: string, tilt: Tilt | undefined, commit = true) =>
  apply(id, (item) => ({ rotation: item.rotation, tilt }), commit);

export const upsideDown = (id: string) => setTilt(id, [Math.PI, 0]);
