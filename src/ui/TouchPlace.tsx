/**
 * Placing furniture with a finger. Touch has no hover or HTML5 drag, so this layer takes the finger and
 * feeds the scene the same drag events a mouse drop would.
 */
import { Check, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { getAsset } from '../catalog';
import { useStore } from '../store';

/** The piece rides this far above the finger so the thumb doesn't hide it. */
const LIFT = 56;

function send(type: 'dragover' | 'drop', x: number, y: number) {
  const id = useStore.getState().draggingAssetId;
  const canvas = document.querySelector('.stage canvas');
  if (!id || !canvas) return;
  const dataTransfer = new DataTransfer();
  dataTransfer.setData('application/x-asset', id);
  canvas.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer }));
}

export function TouchPlace() {
  const assetId = useStore((s) => s.draggingAssetId);
  const imported = useStore((s) => s.imported);
  const asset = assetId ? getAsset(assetId, imported) : undefined;
  const at = useRef<[number, number]>([0, 0]);
  const press = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const [moved, setMoved] = useState(false);

  // Show the piece straight away, in the middle of what is visible.
  useEffect(() => {
    if (!assetId) return;
    setMoved(false);
    at.current = [innerWidth / 2, innerHeight * 0.55];
    send('dragover', ...at.current);
  }, [assetId]);

  const cancel = () => useStore.getState().set({ draggingAssetId: null });
  const end = (e: PointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    if (!p.moved && e.type === 'pointerup') send('drop', e.clientX, e.clientY);
  };

  return (
    <>
      <div
        className="place-layer"
        onPointerDown={(e) => {
          if (press.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p || p.id !== e.pointerId) return;
          if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) return;
          p.moved = true;
          setMoved(true);
          at.current = [e.clientX, e.clientY - LIFT];
          send('dragover', ...at.current);
        }}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <div className="place-bar glass" role="group" aria-label="Place furniture">
        <p role="status">
          <strong>{asset?.name}</strong>
          <span>{moved ? 'Press Place to put it here' : 'Tap a spot, or drag to position'}</span>
        </p>
        <button className="btn" aria-label="Cancel placing" onClick={cancel}><X />Cancel</button>
        <button className="btn primary" onClick={() => send('drop', ...at.current)}><Check />Place</button>
      </div>
    </>
  );
}
