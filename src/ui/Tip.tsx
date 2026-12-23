import { Tooltip } from '@base-ui/react/tooltip';
import { useState, type ReactElement } from 'react';
import { COARSE, useMedia } from './media';

/** Tooltip with an optional keyboard shortcut. The child must accept a ref and DOM props. */
export function Tip({ label, keys, side = 'bottom', children }: { label: string; keys?: string; side?: 'top' | 'bottom' | 'left' | 'right'; children: ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = useState(false);
  // Touch has no hover; a tooltip there would only linger after a tap.
  if (useMedia(COARSE)) return children;
  return (
    <Tooltip.Root
      open={open}
      disableHoverablePopup
      onOpenChange={(next, details) => {
        // A hovering tooltip must not swallow Esc: close it, and let the shortcut see the key.
        if (details.reason === 'escape-key') {
          details.cancel();
          details.allowPropagation();
        }
        setOpen(next);
      }}
    >
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner className="layer tip-layer" side={side} sideOffset={8} collisionPadding={8}>
          <Tooltip.Popup className="tip">
            {label}
            {keys && <kbd>{keys}</kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
