import { Menu } from '@base-ui/react/menu';
import { ArrowLeft, Camera, Check, Download, Eye, Lock, LockOpen, Magnet, Redo2, Ruler, Undo2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useStore } from '../store';
import { Dock } from './Dock';
import { toggleFurnitureLock } from './lock';
import { PHONE, useMedia } from './media';
import { MODES } from './modes';
import { MOD } from './shortcuts';
import { Tip } from './Tip';

export function Toolbar() {
  return useMedia(PHONE) ? <Dock /> : <FloatingToolbar />;
}

function FloatingToolbar() {
  const s = useStore();
  const photo = s.renderMode === 'photo';
  const viewpoints = s.apartment?.viewpoints ?? [];
  const done = s.photo.samples / s.photo.target;

  return (
    <div className="toolbar glass" role="toolbar" aria-label="View tools">
      <div className="segmented" role="group" aria-label="Camera mode">
        {MODES.map(([mode, label, Icon], i) => (
          <Tip key={mode} label={`${label} view`} keys={String(i + 1)}>
            <button aria-pressed={s.cameraMode === mode} aria-label={label} onClick={() => s.set({ cameraMode: mode })}>
              {s.cameraMode === mode && <motion.span layoutId="camera-thumb" className="thumb-pill" />}
              <Icon />
              <span className="label">{label}</span>
            </button>
          </Tip>
        ))}
      </div>

      {viewpoints.length > 0 && (
        <Menu.Root modal={false}>
          <Tip label="Viewpoints">
            <Menu.Trigger className="ib" aria-label="Viewpoints">
              <Eye />
            </Menu.Trigger>
          </Tip>
          <Menu.Portal>
            <Menu.Positioner className="layer" sideOffset={10} collisionPadding={8}>
              <Menu.Popup className="glass pop menu">
                <Menu.Group>
                  <Menu.GroupLabel className="menu-label">Look from</Menu.GroupLabel>
                  {viewpoints.map((v) => (
                    <Menu.Item key={v.id} className="menu-item" onClick={() => s.goTo(v.id)}>
                      <span>{v.name}</span>
                      {s.viewpointId === v.id && <Check className="end" />}
                    </Menu.Item>
                  ))}
                </Menu.Group>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}

      {!photo && (
        <>
          <span className="sep" />
          <Tip label="Undo" keys={`${MOD}Z`}>
            <button className="ib" aria-label="Undo" disabled={!s.past.length} onClick={s.undo}>
              <Undo2 />
            </button>
          </Tip>
          <Tip label="Redo" keys={`⇧${MOD}Z`}>
            <button className="ib" aria-label="Redo" disabled={!s.future.length} onClick={s.redo}>
              <Redo2 />
            </button>
          </Tip>
          <span className="sep wide-only" />
          <Tip label="Snap to walls and grid" keys="G">
            <button className="ib" aria-label="Snap" aria-pressed={s.snap} onClick={() => s.set({ snap: !s.snap })}>
              <Magnet />
            </button>
          </Tip>
          <Tip label={s.furnitureLocked ? 'Unlock furniture (L)' : 'Lock furniture (L)'}>
            <button className="ib" aria-label="Lock furniture" aria-pressed={s.furnitureLocked} onClick={toggleFurnitureLock}>
              {s.furnitureLocked ? <Lock /> : <LockOpen />}
            </button>
          </Tip>
          <Tip label="Measurements" keys="M">
            <button className="ib" aria-label="Measurements" aria-pressed={s.showMeasurements} onClick={() => s.set({ showMeasurements: !s.showMeasurements })}>
              <Ruler />
            </button>
          </Tip>
        </>
      )}

      <span className="sep" />
      {photo ? (
        <>
          <span className="samples">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="8" />
              <circle cx="10" cy="10" r="8" className="arc" pathLength="1" strokeDasharray={`${done} 1`} />
            </svg>
            <span role="status" aria-label={`${s.photo.samples} of ${s.photo.target} samples`} title={`${s.photo.samples} of ${s.photo.target} samples`}>
              {Math.floor(done * 100)}%
            </span>
          </span>
          <Tip label="Save the picture as an image file">
            <button className="ib" aria-label="Save image" disabled={!s.photo.clean} onClick={() => dispatchEvent(new CustomEvent('viewport:save-image'))}>
              <Download />
            </button>
          </Tip>
          <Tip label="Back to editing" keys="Esc">
            <button className="btn primary pill" aria-label="Back to editing" onClick={() => s.set({ renderMode: 'live' })}>
              <ArrowLeft />
              <span className="label">Back to editing</span>
            </button>
          </Tip>
        </>
      ) : (
        <Tip label="Render a photo of this view">
          <button
            className="btn primary pill"
            aria-label="Photo"
            disabled={!s.apartment}
            onClick={() => s.set({ renderMode: 'photo', draggingAssetId: null, photo: { ...s.photo, samples: 0 } })}
          >
            <Camera />
            <span className="label">Photo</span>
          </button>
        </Tip>
      )}
    </div>
  );
}
