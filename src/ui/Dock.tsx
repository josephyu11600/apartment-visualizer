/** Phone layout of the view tools: a labelled bottom dock, undo/redo up top, the rest in a sheet. */
import { Switch } from '@base-ui/react/switch';
import { ArrowLeft, Camera, Download, Ellipsis, Lock, LockOpen, Plus, Redo2, Undo2, X } from 'lucide-react';
import { useStore } from '../store';
import { toggleFurnitureLock } from './lock';
import { MODES } from './modes';
import { useUi } from './uiStore';

export function Dock() {
  const s = useStore();
  const drawer = useUi((u) => u.drawer);
  const setUi = useUi((u) => u.set);
  const toggle = (next: 'catalogue' | 'more') => setUi({ drawer: drawer === next ? null : next });

  if (s.renderMode === 'photo') {
    const percent = Math.floor((s.photo.samples / s.photo.target) * 100);
    return (
      <div className="dock glass" role="toolbar" aria-label="Photo tools">
        <button onClick={() => s.set({ renderMode: 'live' })}><ArrowLeft /><span>Back</span></button>
        <div className="progress">
          <span role="status">{percent < 100 ? `Rendering ${percent}%` : 'Photo ready'}</span>
          <progress max={100} value={percent} aria-label="Photo quality" />
        </div>
        <button className="go" disabled={!s.photo.clean} onClick={() => dispatchEvent(new CustomEvent('viewport:save-image'))}><Download /><span>Save</span></button>
      </div>
    );
  }

  return (
    <>
      <div className="history glass" role="group" aria-label="History">
        <button className="ib" aria-label="Undo" disabled={!s.past.length} onClick={s.undo}><Undo2 /></button>
        <button className="ib" aria-label="Redo" disabled={!s.future.length} onClick={s.redo}><Redo2 /></button>
      </div>
      <div className="dock glass" role="toolbar" aria-label="View tools">
        {MODES.map(([mode, label, Icon]) => (
          <button key={mode} className="mode" aria-pressed={s.cameraMode === mode} onClick={() => s.set({ cameraMode: mode })}>
            <Icon /><span>{label}</span>
          </button>
        ))}
        <button aria-label="Lock furniture" aria-pressed={s.furnitureLocked} onClick={toggleFurnitureLock}>
          {s.furnitureLocked ? <Lock /> : <LockOpen />}<span>{s.furnitureLocked ? 'Locked' : 'Lock'}</span>
        </button>
        <button aria-label="Add furniture" aria-expanded={drawer === 'catalogue'} disabled={!s.apartment} onClick={() => toggle('catalogue')}>
          <Plus /><span>Add</span>
        </button>
        <button disabled={!s.apartment} onClick={() => { setUi({ drawer: null }); s.set({ renderMode: 'photo', draggingAssetId: null, photo: { ...s.photo, samples: 0 } }); }}>
          <Camera /><span>Photo</span>
        </button>
        <button aria-label="More view tools" aria-expanded={drawer === 'more'} onClick={() => toggle('more')}>
          <Ellipsis /><span>More</span>
        </button>
      </div>
      {drawer === 'more' && <More />}
    </>
  );
}

function More() {
  const s = useStore();
  const close = () => useUi.getState().set({ drawer: null });
  const toggles = [
    ['Snap to walls and grid', s.snap, (snap: boolean) => s.set({ snap })],
    ['Show measurements', s.showMeasurements, (showMeasurements: boolean) => s.set({ showMeasurements })],
  ] as const;
  return (
    <aside className="more glass bottom-sheet" aria-label="More view tools">
      <header>
        <h2>View</h2>
        <button className="ib" aria-label="Close" onClick={close}><X /></button>
      </header>
      <div className="sheet-scroll">
        {toggles.map(([label, on, change]) => (
          <label key={label} className="toggle-row">
            {label}
            <Switch.Root className="switch" checked={on} onCheckedChange={change}>
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
          </label>
        ))}
        {!!s.apartment?.viewpoints.length && (
          <>
            <h3>Look from</h3>
            <div className="chips wrap">
              {s.apartment.viewpoints.map((v) => (
                <button key={v.id} aria-pressed={s.viewpointId === v.id} onClick={() => { s.goTo(v.id); close(); }}>{v.name}</button>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
