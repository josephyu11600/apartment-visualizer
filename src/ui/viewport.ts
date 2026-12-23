/** Browser viewport chores for phones. */
import { useEffect } from 'react';

export function useMobileViewport() {
  useEffect(() => {
    // iOS overlays the keyboard instead of resizing the page; sheets sit above it using --kb.
    const view = window.visualViewport;
    const update = () => {
      const covered = view ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
      document.documentElement.style.setProperty('--kb', `${covered > 80 ? covered : 0}px`);
    };
    // A long press must orbit or drag, not open a menu.
    const quiet = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('.stage, .place-layer, .joystick, .dock')) e.preventDefault();
    };
    view?.addEventListener('resize', update);
    view?.addEventListener('scroll', update);
    addEventListener('contextmenu', quiet);
    return () => {
      view?.removeEventListener('resize', update);
      view?.removeEventListener('scroll', update);
      removeEventListener('contextmenu', quiet);
    };
  }, []);
}
