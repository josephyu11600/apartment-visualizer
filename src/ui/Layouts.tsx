/** Layouts saved in this browser: save the current one under a name, open an earlier one. */
import { Check, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { deleteLayout, freeName, listLayouts, putLayout, type SavedLayout } from '../lib/layouts';
import { useStore } from '../store';
import { Dialog } from './Dialog';
import { currentText, openSaved, projectData } from './session';
import { useUi } from './uiStore';

/** A small picture of the view on screen. */
function snapshot() {
  const view = document.querySelector<HTMLCanvasElement>('.stage canvas');
  if (!view?.width) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = 192; canvas.height = 144;
  const scale = Math.max(canvas.width / view.width, canvas.height / view.height), w = view.width * scale, h = view.height * scale;
  canvas.getContext('2d')!.drawImage(view, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  return canvas.toDataURL('image/jpeg', 0.75);
}

const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const FAILED = "This browser wouldn't store the layout. Use \"Save project\" to keep it as a file.";

export function Layouts() {
  const open = useUi((s) => s.layoutsOpen);
  return open ? <Panel /> : null;
}

function Panel() {
  const [layouts, setLayouts] = useState<SavedLayout[] | null>(null);
  const [name, setName] = useState('');
  const [asking, setAsking] = useState<{ id: string; what: 'open' | 'delete' } | null>(null);
  const currentId = useUi((s) => s.layoutId);
  const apartment = useStore((s) => s.apartment);
  const { set } = useUi.getState();
  const refresh = () => listLayouts().then(setLayouts, () => { setLayouts([]); set({ alert: FAILED }); });
  useEffect(() => { void refresh(); }, []); // eslint-disable-line

  const current = layouts?.find((l) => l.id === currentId);
  const changed = currentText() !== current?.data;
  const save = async (target: { id?: string; name: string }) => {
    const project = projectData();
    if (!project) return;
    try {
      const saved = await putLayout({ ...target, picture: snapshot() }, project);
      set({ layoutId: saved.id, notice: `Saved "${saved.name}".` });
      setName('');
      await refresh();
    } catch { set({ alert: FAILED }); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save({ name: freeName(name.trim() || apartment?.name || 'Layout', layouts?.map((l) => l.name) ?? []) });
  };
  const close = () => set({ layoutsOpen: false });
  const openLayout = async (layout: SavedLayout) => { close(); if (await openSaved(layout.data, layout.name)) set({ layoutId: layout.id }); };
  const remove = async (layout: SavedLayout) => {
    try { await deleteLayout(layout.id); } catch { set({ alert: FAILED }); }
    setAsking(null);
    if (layout.id === currentId) set({ layoutId: null });
    await refresh();
  };

  return (
    <Dialog title="My layouts" onClose={close}>
      {current && (
        <button className="btn primary" disabled={!changed} onClick={() => void save({ id: current.id, name: current.name })}>
          {changed ? `Save changes to "${current.name}"` : `"${current.name}" is up to date`}
        </button>
      )}
      <form onSubmit={submit}>
        <div className="save-row">
          <input aria-label="Name for this layout" placeholder={current ? 'Save as a new layout…' : 'Name this layout'} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <button className={current ? 'btn' : 'btn primary'} disabled={!apartment}>Save</button>
        </div>
      </form>
      {layouts?.length === 0 && <p className="muted">Nothing saved yet. Saved layouts stay in this browser, on this device.</p>}
      <ul className="layouts">
        {layouts?.map((layout) => (
          <li key={layout.id}>
            <button className="layout" onClick={() => (changed && useStore.getState().past.length ? setAsking({ id: layout.id, what: 'open' }) : void openLayout(layout))} aria-label={`Open ${layout.name}`}>
              {layout.picture ? <img src={layout.picture} alt="" /> : <span className="blank" />}
              <span><b>{layout.name}</b><small>{when.format(layout.savedAt)}</small></span>
              {layout.id === currentId && <Check aria-label="Open now" />}
            </button>
            <button className="ib danger" aria-label={`Delete ${layout.name}`} onClick={() => setAsking({ id: layout.id, what: 'delete' })}><Trash2 /></button>
            {asking?.id === layout.id && (
              <div className="ask" role="alert">
                <span>{asking.what === 'open' ? 'Changes since your last save will be lost.' : 'Delete this layout for good?'}</span>
                <button className="btn small" onClick={() => setAsking(null)}>Cancel</button>
                <button className="btn small" onClick={() => void (asking.what === 'open' ? openLayout(layout) : remove(layout))}>{asking.what === 'open' ? 'Open anyway' : 'Delete'}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
