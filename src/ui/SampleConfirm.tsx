/** Asked before a sample replaces a layout with edits in it. */
import { Dialog } from './Dialog';
import { loadSample, saveProject } from './session';
import { useUi } from './uiStore';

export function SampleConfirm() {
  const pending = useUi((s) => s.pendingSample);
  if (!pending) return null;
  const close = () => useUi.getState().set({ pendingSample: null });
  const open = () => {
    close();
    void loadSample(pending.file);
  };
  return (
    <Dialog title={`Open ${pending.name}?`} onClose={close}>
      <p>Your current layout will be replaced. Save it first if you want to keep it.</p>
      <div className="actions stack">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn" onClick={open}>Open anyway</button>
        <button className="btn primary" autoFocus onClick={() => void saveProject().then((saved) => saved && open())}>Save project</button>
      </div>
    </Dialog>
  );
}
