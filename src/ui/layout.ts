/** Where panels may go, and when they should keep out of the way. */
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { Box3, Vector3 } from 'three';
import { sceneRefs } from '../scene/refs';
import { useStore } from '../store';

/** Too small for a side panel: the inspector becomes a one-row bar. Mirrored in app.css. */
const COMPACT = '(max-width: 899px), (max-height: 619px)';

export function useCompact() {
  return useSyncExternalStore(
    (changed) => {
      const query = matchMedia(COMPACT);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => matchMedia(COMPACT).matches,
  );
}

/** Non-null while a pointer is held down in the scene; `held` is what was selected before the press. */
export function useScenePress(onPress: () => void) {
  const [press, setPress] = useState<{ held: string | null } | null>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || !(e.target instanceof Element) || !e.target.closest('.stage')) return;
      setPress({ held: useStore.getState().selectedId });
      onPress();
    };
    const up = (e: Event) => {
      if (!(e instanceof PointerEvent) || e.isPrimary) setPress(null);
    };
    // Capture phase: this has to run before the scene changes the selection.
    addEventListener('pointerdown', down, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
    addEventListener('blur', up);
    return () => {
      removeEventListener('pointerdown', down, true);
      removeEventListener('pointerup', up, true);
      removeEventListener('pointercancel', up, true);
      removeEventListener('blur', up);
    };
  }, [onPress]);
  return press;
}

type Rect = [left: number, top: number, right: number, bottom: number];

/** The item's bounding box in window pixels, or null if it can't be seen. */
function screenRect(id: string): Rect | null {
  const group = sceneRefs.items.get(id);
  const camera = sceneRefs.camera;
  if (!group || !camera) return null;
  camera.updateMatrixWorld();
  const box = new Box3().setFromObject(group);
  const rect: Rect = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const v = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
    if (v.z > 1) continue;
    const x = ((v.x + 1) / 2) * innerWidth;
    const y = ((1 - v.y) / 2) * innerHeight;
    rect[0] = Math.min(rect[0], x);
    rect[1] = Math.min(rect[1], y);
    rect[2] = Math.max(rect[2], x);
    rect[3] = Math.max(rect[3], y);
  }
  return rect;
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/** The side of the screen where a panel of this size hides less of the item. Right unless left is better. */
export function sideFor(id: string, width: number, height: number): 'left' | 'right' {
  const item = screenRect(id);
  if (!item) return 'right';
  // Matches .inspector and .inspector.dock-left (which clears the rail).
  const right = overlap(item, [innerWidth - 12 - width, 64, innerWidth - 12, 64 + height]);
  const left = overlap(item, [62, 64, 62 + width, 64 + height]);
  return left < right ? 'left' : 'right';
}

/**
 * While a bottom (or, in landscape, side) sheet is open, shifts the picture so the item isn't behind it.
 * A view offset moves projection and picking together, so the camera itself stays where the user left it.
 */
export function useClearOfSheet(panel: RefObject<HTMLElement | null>, id: string, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      const el = panel.current;
      const camera = sceneRefs.camera;
      const item = screenRect(id);
      if (!el || !camera || !item) return;
      // offset* ignores the entrance animation's transform.
      const { offsetTop: top, offsetLeft: left } = el;
      const side = left > innerWidth * 0.35;
      const want = side ? (item[0] + item[2]) / 2 - left / 2 : (item[1] + item[3]) / 2 - (60 + top) / 2;
      const hidden = side ? item[2] > left - 8 : item[3] > top - 8;
      if (!hidden || want <= 0) return;
      const shift = Math.min(want, side ? innerWidth - left : innerHeight - top);
      camera.setViewOffset(innerWidth, innerHeight, side ? shift : 0, side ? 0 : shift, innerWidth, innerHeight);
    });
    return () => {
      cancelAnimationFrame(frame);
      sceneRefs.camera?.clearViewOffset();
    };
  }, [panel, id, active]);
}
