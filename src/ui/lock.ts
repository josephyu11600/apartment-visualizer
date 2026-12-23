/** "Lock furniture": everything stays put and drags only move the camera. */
import { useEffect } from 'react';
import { useStore } from '../store';
import { useUi } from './uiStore';

export function toggleFurnitureLock() {
  const s = useStore.getState();
  if (s.furnitureLocked) {
    s.set({ furnitureLocked: false });
    useUi.getState().set({ notice: 'Furniture unlocked.' });
  } else {
    s.set({ furnitureLocked: true, draggingAssetId: null });
    s.select(null);
    useUi.getState().set({ notice: 'Furniture locked. Drag anywhere to look around.' });
  }
}

/** Picking something to place unlocks, however it was picked. */
export function useUnlockOnPlace() {
  useEffect(
    () =>
      useStore.subscribe((s, p) => {
        if (!s.furnitureLocked || !s.draggingAssetId || s.draggingAssetId === p.draggingAssetId) return;
        s.set({ furnitureLocked: false });
        useUi.getState().set({ notice: 'Furniture unlocked so you can place it.' });
      }),
    [],
  );
}
