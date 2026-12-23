import { useSyncExternalStore } from 'react';

/** Too narrow or short for floating toolbars: bottom dock and bottom sheets. Mirrored in app.css. */
export const PHONE = '(max-width: 899px), (max-height: 499px)';
export const COARSE = '(pointer: coarse)';

export function useMedia(query: string) {
  return useSyncExternalStore(
    (changed) => {
      const list = matchMedia(query);
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
  );
}
