/** Thumb stick for walking on touch screens. Writes `navigation.stick`: x right, y forward, both −1..1. */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { navigation } from '../scene/navigation';

const RANGE = 40;
const HINT_KEY = 'walk-hint-seen';

const push = (x: number, y: number) => {
  Object.assign(navigation.stick, { x, y });
};

const seen = () => {
  try {
    return localStorage.getItem(HINT_KEY) !== null;
  } catch {
    return false;
  }
};

export function Joystick() {
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const [hint, setHint] = useState(() => !seen());
  const held = useRef<number | null>(null);

  useEffect(() => () => push(0, 0), []);
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => {
      setHint(false);
      try {
        localStorage.setItem(HINT_KEY, '1');
      } catch {
        // Shown again next time; harmless.
      }
    }, 6000);
    return () => clearTimeout(timer);
  }, [hint]);

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (held.current !== e.pointerId) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left - box.width / 2) / RANGE;
    const y = (e.clientY - box.top - box.height / 2) / RANGE;
    const length = Math.max(1, Math.hypot(x, y));
    setKnob([(x / length) * RANGE, (y / length) * RANGE]);
    push(x / length, -y / length);
  };
  const stop = (e: PointerEvent) => {
    if (held.current !== e.pointerId) return;
    held.current = null;
    setKnob([0, 0]);
    push(0, 0);
  };

  return (
    <>
      {hint && <p className="walk-hint glass" role="status">Drag to look, tap the floor to move</p>}
      <div
        className={knob[0] || knob[1] ? 'joystick glass held' : 'joystick glass'}
        role="application"
        aria-label="Walking joystick"
        onPointerDown={(e) => {
          if (held.current !== null) return;
          held.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
      >
        <span style={{ translate: `${knob[0]}px ${knob[1]}px` }} />
      </div>
    </>
  );
}
