import { useEffect, useRef, useState } from 'react';
import { startPhoto, type PhotoStatus } from './photo';
import { download } from './Viewport';

export function PhotoMode() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<PhotoStatus>({ message: 'Preparing the scene…' });
  useEffect(() => {
    const abort = new AbortController();
    startPhoto(canvas.current!, setStatus, abort.signal).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      console.error(error);
      setStatus({ error: error instanceof Error ? error.message : String(error) });
    });
    const save = () => canvas.current?.toBlob((blob) => blob && download(blob), 'image/png');
    window.addEventListener('viewport:save-image', save);
    return () => { abort.abort(); window.removeEventListener('viewport:save-image', save); };
  }, []);
  return (
    <div style={{ position: 'absolute', inset: 0, background: status.visible ? '#000' : 'transparent' }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block', opacity: status.visible ? 1 : 0, transition: 'opacity .4s' }} />
      {(status.message || status.error) && (
        <div role="status" style={{ position: 'absolute', left: '50%', bottom: 32, transform: 'translateX(-50%)', maxWidth: 460, padding: '10px 14px', borderRadius: 8, background: 'rgba(247,247,244,.94)', color: '#23262a', font: '13px system-ui' }}>
          {status.error ? `Photo mode could not start. ${status.error}` : status.message}
        </div>
      )}
    </div>
  );
}
