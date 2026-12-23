import { useEffect } from 'react';
import { useStore, type CameraMode } from '../store';
import { toggleFurnitureLock } from './lock';
import { tipBy, upsideDown } from './tipping';

export const isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl+';

const MODES: Record<string, CameraMode> = { '1': 'orbit', '2': 'walk', '3': 'plan' };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input:not([type=checkbox], [type=radio], [type=range], [type=button]), textarea, select, [role="dialog"], [role="menu"], [role="listbox"]') !== null);

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || isTyping(e.target)) return;
      const s = useStore.getState();
      const editing = s.renderMode === 'live';
      const item = s.items.find((i) => i.id === s.selectedId);
      const key = e.key.toLowerCase();

      if (e.metaKey || e.ctrlKey) {
        if (!editing) return;
        if (key === 'z') s[e.shiftKey ? 'redo' : 'undo']();
        else if (key === 'd' && item) s.duplicateItem(item.id);
        else return;
      } else if (key === 'escape') {
        if (!editing) s.set({ renderMode: 'live' });
        else if (s.draggingAssetId) s.set({ draggingAssetId: null });
        else s.select(null);
      } else if (key === '1' || key === '2' || key === '3') s.set({ cameraMode: MODES[key]! });
      else if (key === 'g') s.set({ snap: !s.snap });
      else if (editing && key === 'l') {
        if (!e.repeat) toggleFurnitureLock();
      }
      else if (key === 'm') s.set({ showMeasurements: !s.showMeasurements });
      else if (editing && item && !item.locked && (key === 'delete' || key === 'backspace')) s.removeItem(item.id);
      else if (editing && item && !item.locked && key === 'r')
        s.updateItem(item.id, { rotation: item.rotation + ((e.shiftKey ? -15 : 15) * Math.PI) / 180 });
      else if (editing && item && !item.locked && key === 't') tipBy(item.id, e.shiftKey ? 'z' : 'x', Math.PI / 2);
      else if (editing && item && !item.locked && key === 'u') upsideDown(item.id);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}
