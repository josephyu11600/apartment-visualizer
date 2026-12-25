/**
 * Placing furniture with a finger. Touch has no hover or HTML5 drag, so this layer takes the finger and
 * feeds the scene the same drag events a mouse drop would.
 */
import { Check, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { getAsset } from '../catalog';
import { Vector3 } from 'three';
import { polygonArea } from '../apartment/geometry';
import { sceneRefs } from '../scene/refs';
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

/** Where to start looking: seen from outside, the middle of the biggest room; indoors, straight ahead. */
function startSpot(): [number, number] {
  const middle: [number, number] = [innerWidth / 2, innerHeight * 0.5];
  const rooms = useStore.getState().apartment?.rooms.filter((r) => !r.outdoor) ?? [];
  if (sceneRefs.inside || !sceneRefs.camera || !rooms.length) return middle;
  const biggest = rooms.reduce((a, b) => (polygonArea(b.polygon) > polygonArea(a.polygon) ? b : a));
  const xs = biggest.polygon.map((p) => p[0]), zs = biggest.polygon.map((p) => p[1]);
  const p = new Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2).project(sceneRefs.camera);
  // Zoomed in on another part of the home, stay there.
  return Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.6 ? [((p.x + 1) / 2) * innerWidth, ((1 - p.y) / 2) * innerHeight] : middle;
}

/** The free spot nearest to there, so a new piece doesn't start out inside another. */
function openSpot(): [number, number] {
  const [x, y] = startSpot();
  const reach = Math.min(innerWidth * 0.42, innerHeight * 0.32);
  for (let ring = 0; ring <= 6; ring++) {
    const spokes = ring ? 12 : 1;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * 2 * Math.PI + Math.PI / 2;
      const spot: [number, number] = [x + Math.cos(a) * reach * (ring / 6), y + Math.sin(a) * reach * (ring / 6)];
      if (sceneRefs.tryPlace?.(...spot)) return spot;
    }
  }
  return [x, y];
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
    at.current = openSpot();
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
