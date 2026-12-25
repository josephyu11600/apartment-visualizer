import { useEffect, useRef, useState } from 'react';
import { startPhoto, type PhotoStatus } from './photo';
import { download } from './Viewport';

/**
 * Traced light picks up more of the sky's blue than the live approximation that white balance was measured on. This is the
 * colour to multiply the photo by so that its overall cast sits near the live view's.
 */
function castBetween(photo: HTMLCanvasElement, live: HTMLCanvasElement | null) {
  const mean = (source: HTMLCanvasElement) => {
    const small = document.createElement('canvas');
    small.width = small.height = 32;
    const context = small.getContext('2d')!;
    context.drawImage(source, 0, 0, 32, 32);
    const { data } = context.getImageData(0, 0, 32, 32);
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += data[i + k]!;
    const total = sum[0]! + sum[1]! + sum[2]!;
    return total ? sum.map((v) => v / total) : null;
  };
  const from = mean(photo), to = live && mean(live);
  if (!from || !to) return '#fff';
  const gain = from.map((v, i) => Math.min(1.12, Math.max(0.88, to[i]! / Math.max(v, 0.01))));
  const top = Math.max(...gain);
  return `rgb(${gain.map((v) => Math.round((255 * v) / top)).join(' ')})`;
}

/** The live view stays up until the first clean picture is ready, and each better one replaces the last: noise is never shown. */
export function PhotoMode() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<PhotoStatus>({ message: 'Preparing the scene…' });
  useEffect(() => {
    const abort = new AbortController();
    let tint: string | undefined;
    const onClean = () => {
      const from = canvas.current, to = shown.current;
      if (!from || !to) return;
      to.width = from.width;
      to.height = from.height;
      const picture = to.getContext('2d')!;
      picture.drawImage(from, 0, 0);
      tint ??= castBetween(from, document.querySelector<HTMLCanvasElement>('.stage canvas[data-engine]'));
      picture.globalCompositeOperation = 'multiply';
      picture.fillStyle = tint;
      picture.fillRect(0, 0, to.width, to.height);
      setVisible(true);
    };
    startPhoto(canvas.current!, setStatus, onClean, abort.signal).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      console.error(error);
      setStatus({ error: error instanceof Error ? error.message : String(error) });
    });
    const save = () => shown.current?.width && shown.current.toBlob((blob) => blob && download(blob), 'image/png');
    window.addEventListener('viewport:save-image', save);
    return () => { abort.abort(); window.removeEventListener('viewport:save-image', save); };
  }, []);
  const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' } as const;
  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <canvas ref={canvas} style={{ ...fill, opacity: 0 }} />
      <canvas ref={shown} width={0} height={0} style={{ ...fill, objectFit: 'cover', opacity: visible ? 1 : 0, transition: 'opacity .4s' }} />
      {(status.message || status.error) && (
        <div role="status" style={{ position: 'absolute', left: '50%', bottom: 32, transform: 'translateX(-50%)', maxWidth: 460, padding: '10px 14px', borderRadius: 8, background: 'rgba(247,247,244,.94)', color: '#23262a', font: '13px system-ui' }}>
          {status.error ? `Photo mode could not start. ${status.error}` : status.message}
        </div>
      )}
    </div>
  );
}
