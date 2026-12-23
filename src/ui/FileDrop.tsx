import { FileUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { openFile } from './session';
import { useUi } from './uiStore';

/** Accepts .json and .glb files dropped anywhere on the window. Catalogue drags pass through. */
export function FileDrop() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(false);
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      if (/\.glb$/i.test(file.name)) useUi.getState().set({ importFile: file });
      else if (/\.json$/i.test(file.name)) void openFile(file);
      else useUi.getState().set({ alert: `${file.name} can't be opened. Drop a .json apartment or project, or a .glb model.` });
    };
    addEventListener('dragover', onOver, true);
    addEventListener('dragleave', onLeave, true);
    addEventListener('drop', onDrop, true);
    return () => {
      removeEventListener('dragover', onOver, true);
      removeEventListener('dragleave', onLeave, true);
      removeEventListener('drop', onDrop, true);
    };
  }, []);
  return over ? (
    <div className="dropzone">
      <div className="glass">
        <FileUp />
        <strong>Drop to open</strong>
        <span>A .json apartment or project, or a .glb model to import</span>
      </div>
    </div>
  ) : null;
}
