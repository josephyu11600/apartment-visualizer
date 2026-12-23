import { Dialog as Base } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/** Modal dialog: focus is trapped and returned, Esc closes. */
export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  // Clicking outside must not throw away what was typed.
  return (
    <Base.Root open disablePointerDismissal onOpenChange={(open) => !open && onClose()}>
      <Base.Portal>
        <Base.Backdrop className="scrim" />
        <Base.Popup className="dialog glass">
          <header>
            <Base.Title>{title}</Base.Title>
            <Base.Close className="ib small" aria-label="Close dialog">
              <X />
            </Base.Close>
          </header>
          {children}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}
