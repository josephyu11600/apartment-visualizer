import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useStore } from '../store';
import { parseNumber } from './format';
import { COARSE, useMedia } from './media';

interface Props {
  label: string;
  /** Short inline axis label; `label` stays the accessible name. */
  short?: ReactNode;
  value: number;
  unit: string;
  onCommit(value: number): void;
  /** Enables drag-on-label; called with in-between values after one beginEdit(). */
  onScrub?(value: number): void;
  min?: number;
  max?: number;
  disabled?: boolean;
  title?: string;
}

/** Enter or blur commits; anything that isn't a number in range reverts. */
export function NumberField({ label, short, value, unit, onCommit, onScrub, min = -Infinity, max = Infinity, disabled, title }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; from: number; moved: boolean } | null>(null);
  // On touch, dragging the label would fight scrolling (and close the sheet it sits in).
  const scrub = useMedia(COARSE) ? undefined : onScrub;
  const commit = () => {
    if (draft === null) return;
    const next = parseNumber(draft);
    setDraft(null);
    if (next !== null && next >= min && next <= max && next !== value) onCommit(next);
  };

  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !scrub) return;
    const delta = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(delta) < 3) return;
      d.moved = true;
      useStore.getState().beginEdit();
      useStore.getState().set({ interacting: true });
    }
    scrub(Math.min(max, Math.max(min, Math.round(d.from + delta * (e.shiftKey ? 0.1 : 1)))));
  };
  const end = () => {
    if (drag.current?.moved) useStore.getState().set({ interacting: false });
    else if (drag.current) input.current?.focus();
    drag.current = null;
  };

  return (
    <div className="num" title={title}>
      <span
        className={scrub && !disabled ? 'axis scrub' : 'axis'}
        aria-hidden="true"
        onPointerDown={(e) => {
          if (e.button !== 0 || disabled) return;
          e.preventDefault();
          if (!scrub) return input.current?.focus();
          input.current?.blur();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, from: value, moved: false };
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        {short}
      </span>
      <input
        ref={input}
        aria-label={label}
        inputMode="decimal"
        value={draft ?? String(value)}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
      <span className="unit">{unit}</span>
    </div>
  );
}
