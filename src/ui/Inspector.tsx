import { Switch } from '@base-ui/react/switch';
import { ArrowDownFromLine, ArrowRightFromLine, ArrowUpFromLine, FlipVertical2, ChevronDown, ChevronUp, Copy, Lock, LockOpen, RotateCcw, RotateCw, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAsset, isTilted } from '../catalog';
import type { Asset, Dims, PlacedItem } from '../catalog/types';
import { useStore } from '../store';
import { cm, degrees } from './format';
import { sideFor, useClearOfSheet, useCompact, useScenePress } from './layout';
import { NumberField } from './NumberField';
import { MOD } from './shortcuts';
import { Slider } from './Slider';
import { Tip } from './Tip';
import { setTilt, tipBy, upsideDown } from './tipping';
import { useUi } from './uiStore';

export function Inspector() {
  const item = useStore((s) => s.items.find((i) => i.id === s.selectedId));
  const imported = useStore((s) => s.imported);
  const frozen = useStore((s) => s.furnitureLocked);
  const placing = useStore((s) => s.draggingAssetId !== null);
  const interacting = useStore((s) => s.interacting);
  const compact = useCompact();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const press = useScenePress(useCallback(() => setExpandedId(null), []));
  const asset = item && getAsset(item.assetId, imported);
  // A new selection waits for the finger or button to lift, so nothing appears under a drag.
  const show = item && asset && !frozen && !(compact && placing) && (!press || press.held === item.id);
  const expanded = show && compact && !interacting && expandedId === item.id;

  useEffect(() => {
    if (interacting) setExpandedId(null);
  }, [interacting]);
  // On a small screen the catalogue and the item controls share the same space.
  useEffect(() => {
    if (compact && item?.id) useUi.getState().set({ drawer: null });
  }, [compact, item?.id]);

  return (
    <AnimatePresence>
      {show &&
        (!compact ? (
          <ItemPanel key="inspector" item={item} asset={asset} />
        ) : expanded ? (
          <ItemPanel key="sheet" item={item} asset={asset} onCollapse={() => setExpandedId(null)} />
        ) : (
          <ItemBar key="bar" item={item} asset={asset} onExpand={() => setExpandedId(item.id)} />
        ))}
    </AnimatePresence>
  );
}

function ItemBar({ item, asset, onExpand }: { item: PlacedItem; asset: Asset; onExpand: () => void }) {
  const { updateItem, duplicateItem, removeItem } = useStore.getState();
  const locked = item.locked ?? false;
  const turn = (by: number) => updateItem(item.id, { rotation: item.rotation + (by * Math.PI) / 180 });
  return (
    <motion.aside className="itembar glass" aria-label={`Selected: ${asset.name}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
      <h2 title={asset.name}>{asset.name}</h2>
      <button className="ib" aria-label="Rotate 15° back" disabled={locked} onClick={() => turn(-15)}><RotateCcw /><span className="cap">Left</span></button>
      <button className="ib" aria-label="Rotate 15°" disabled={locked} onClick={() => turn(15)}><RotateCw /><span className="cap">Right</span></button>
      <button className="ib" aria-label={locked ? 'Unpin' : 'Pin in place'} aria-pressed={locked} onClick={() => updateItem(item.id, { locked: !locked })}>
        {locked ? <Lock /> : <LockOpen />}<span className="cap">{locked ? 'Unpin' : 'Pin'}</span>
      </button>
      <button className="ib" aria-label="Duplicate" onClick={() => duplicateItem(item.id)}><Copy /><span className="cap">Copy</span></button>
      <button className="ib danger" aria-label="Delete" disabled={locked} onClick={() => removeItem(item.id)}><Trash2 /><span className="cap">Delete</span></button>
      <button className="btn small" aria-label="Edit" aria-expanded={false} onClick={onExpand}>
        <span className="label">Edit</span>
        <ChevronUp />
      </button>
      <button className="ib done" aria-label="Deselect" onClick={() => useStore.getState().select(null)}><X /></button>
    </motion.aside>
  );
}

/** The full panel: docked to a side on large screens, a short sheet (with `onCollapse`) on small ones. */
function ItemPanel({ item, asset, onCollapse }: { item: PlacedItem; asset: Asset; onCollapse?: () => void }) {
  const { updateItem, select, duplicateItem, removeItem } = useStore.getState();
  const locked = item.locked ?? false;
  const interacting = useStore((s) => s.interacting);
  const drawer = useUi((s) => s.drawer);
  const panel = useRef<HTMLElement>(null);
  const [side, setSide] = useState<'left' | 'right'>('right');
  // Choose the side on selection and after a drag, never during one. The open catalogue owns the left.
  useEffect(() => {
    if (onCollapse || interacting) return;
    const frame = requestAnimationFrame(() => {
      const el = panel.current;
      if (el) setSide(drawer ? 'right' : sideFor(item.id, el.offsetWidth, el.offsetHeight));
    });
    return () => cancelAnimationFrame(frame);
  }, [item.id, interacting, drawer, !onCollapse]);
  const patch = (next: Partial<PlacedItem>, commit = true) => updateItem(item.id, next, { commit });
  const resized = item.dims.some((d, i) => Math.abs(d - asset.dims[i]!) > 0.0005);
  const turn = (by: number) => patch({ rotation: item.rotation + (by * Math.PI) / 180 });

  const sizeField = (axis: number, short: string, label: string) => {
    const next = (v: number) => ({ dims: item.dims.map((d, i) => (i === axis ? v / 100 : d)) as Dims });
    return (
      <NumberField label={label} short={short} unit="cm" value={cm(item.dims[axis]!)} min={1} max={2000} disabled={locked}
        onCommit={(v) => patch(next(v))} onScrub={(v) => patch(next(v), false)} />
    );
  };
  const positionField = (axis: number, short: string, label: string, title: string, min?: number) => {
    const next = (v: number) => ({ position: item.position.map((p, i) => (i === axis ? v / 100 : p)) as [number, number, number] });
    return (
      <NumberField label={label} short={short} title={title} unit="cm" min={min} value={cm(item.position[axis]!)} disabled={locked}
        onCommit={(v) => patch(next(v))} onScrub={(v) => patch(next(v), false)} />
    );
  };
  const tiltField = (axis: 0 | 1, short: string, label: string, title: string) => {
    const next = (v: number) => {
      const tilt: [number, number] = [...(item.tilt ?? [0, 0])];
      tilt[axis] = (v * Math.PI) / 180;
      return tilt;
    };
    const value = Math.round(((item.tilt?.[axis] ?? 0) * 180) / Math.PI);
    return (
      <NumberField label={label} short={short} title={title} unit="°" value={value} disabled={locked}
        onCommit={(v) => setTilt(item.id, next(v))} onScrub={(v) => setTilt(item.id, next(v), false)} />
    );
  };
  useClearOfSheet(panel, item.id, !!onCollapse);
  const rotation = (v: number) => ({ rotation: (v * Math.PI) / 180 });

  return (
    <motion.aside
      ref={panel}
      className={`inspector glass${onCollapse ? ' sheet' : side === 'left' ? ' dock-left' : ''}`}
      aria-label={`Selected: ${asset.name}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
    >
      <header>
        <h2>{asset.name}</h2>
        {onCollapse && (
          <button className="ib small end" aria-label="Collapse" aria-expanded title="Collapse" onClick={onCollapse}>
            <ChevronDown />
          </button>
        )}
        <button className="ib small" aria-label="Deselect" title="Deselect (Esc)" onClick={() => select(null)}>
          <X />
        </button>
      </header>
      <div className="item-actions" role="group" aria-label="Item actions">
        <Tip label={locked ? 'Unpin' : 'Pin in place'}>
          <button className="ib" aria-label={locked ? 'Unpin' : 'Pin in place'} aria-pressed={locked} onClick={() => patch({ locked: !locked })}>
            {locked ? <Lock /> : <LockOpen />}<span className="cap">{locked ? 'Unpin' : 'Pin'}</span>
          </button>
        </Tip>
        <Tip label="Duplicate" keys={`${MOD}D`}>
          <button className="ib" aria-label="Duplicate" onClick={() => duplicateItem(item.id)}>
            <Copy /><span className="cap">Copy</span>
          </button>
        </Tip>
        <Tip label="Delete" keys="⌫">
          <button className="ib danger" aria-label="Delete" disabled={locked} onClick={() => removeItem(item.id)}>
            <Trash2 /><span className="cap">Delete</span>
          </button>
        </Tip>
      </div>

      {/* Keyed so half-typed values never carry over to another item. */}
      <div className="inspector-body" key={item.id}>
        <section>
          <h3>
            Size
            {resized && (
              <button className="link" disabled={locked} title="Go back to the product's real size" onClick={() => patch({ dims: [...asset.dims] })}>
                Reset to real size
              </button>
            )}
          </h3>
          <div className="grid3">
            {sizeField(0, 'W', 'Width')}
            {sizeField(2, 'D', 'Depth')}
            {sizeField(1, 'H', 'Height')}
          </div>
        </section>

        <section>
          <h3>Position</h3>
          <div className="grid3">
            {positionField(0, 'X', 'X position', 'Distance right on the plan')}
            {positionField(2, 'Z', 'Z position', 'Distance down on the plan')}
            {(asset.mount === 'wall' || asset.mount === 'surface') &&
              positionField(1, 'Y', 'Elevation', asset.mount === 'wall' ? 'Height of its middle above the floor' : 'Height of its base above the floor', 0)}
          </div>
          <div className="turn">
            <NumberField label="Rotation" short={<RotateCw />} unit="°" value={degrees(item.rotation)} disabled={locked}
              onCommit={(v) => patch(rotation(v))} onScrub={(v) => patch(rotation(v), false)} />
            <Tip label="Rotate 15° back" keys="⇧R">
              <button className="ib" aria-label="Rotate 15° back" disabled={locked} onClick={() => turn(-15)}><RotateCcw /><span className="cap">Left</span></button>
            </Tip>
            <Tip label="Rotate 15°" keys="R">
              <button className="ib" aria-label="Rotate 15°" disabled={locked} onClick={() => turn(15)}><RotateCw /><span className="cap">Right</span></button>
            </Tip>
            <button className="btn small" aria-label="Rotate 90°" disabled={locked} onClick={() => turn(90)}>90°</button>
          </div>
        </section>

        <section>
          <h3>Tip</h3>
          <div className="tip-angles">
            {tiltField(0, 'F/B', 'Forward or back angle', 'Tipped forward (+) or back (−)')}
            {tiltField(1, 'Side', 'Sideways angle', 'Tipped to one side or the other')}
          </div>
          <div className="tip-actions" role="group" aria-label="Tip">
            <Tip label="Tip forward 90°" keys="T">
              <button className="ib" aria-label="Tip forward 90°" disabled={locked} onClick={() => tipBy(item.id, 'x', Math.PI / 2)}><ArrowDownFromLine /><span>Forward</span></button>
            </Tip>
            <Tip label="Tip sideways 90°" keys="⇧T">
              <button className="ib" aria-label="Tip sideways 90°" disabled={locked} onClick={() => tipBy(item.id, 'z', Math.PI / 2)}><ArrowRightFromLine /><span>Side</span></button>
            </Tip>
            <Tip label="Upside down" keys="U">
              <button className="ib" aria-label="Upside down" disabled={locked} onClick={() => upsideDown(item.id)}><FlipVertical2 /><span>Flip</span></button>
            </Tip>
            <Tip label="Stand up">
              <button className="ib" aria-label="Stand up" disabled={locked || !isTilted(item.tilt)} onClick={() => setTilt(item.id, undefined)}><ArrowUpFromLine /><span>Stand up</span></button>
            </Tip>
          </div>
        </section>

        {asset.source === 'parametric' && asset.colors && (
          <section>
            <h3>Colour</h3>
            <div className="swatches" role="group" aria-label="Colour">
              {[...new Set(asset.colors)].map((color, i, colors) => (
                <button
                  key={color}
                  style={{ background: color }}
                  aria-label={`Colour ${i + 1} of ${colors.length}, ${color}`}
                  aria-pressed={(item.color ?? asset.colors![0]) === color}
                  disabled={locked}
                  onClick={() => patch({ color })}
                />
              ))}
            </div>
          </section>
        )}

        {asset.light && <LightControls item={item} light={item.light ?? { on: true, lumens: asset.light.lumens, temperature: asset.light.temperature }} />}
      </div>
    </motion.aside>
  );
}

function LightControls({ item, light }: { item: PlacedItem; light: NonNullable<PlacedItem['light']> }) {
  // A whole slider drag is one undo step.
  const dragging = useRef(false);
  const end = () => {
    dragging.current = false;
  };
  const { updateItem, beginEdit } = useStore.getState();
  const slide = (next: Partial<typeof light>) => {
    if (!dragging.current) beginEdit();
    dragging.current = true;
    updateItem(item.id, { light: { ...light, ...next } }, { commit: false });
  };
  return (
    <section>
      <h3>
        Light
        <Switch.Root className="switch" aria-label="Light on" checked={light.on} onCheckedChange={(on) => updateItem(item.id, { light: { ...light, on } })}>
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </h3>
      <div className="light-row">
        <span>Brightness</span>
        <NumberField label="Brightness" unit="lm" value={Math.round(light.lumens)} min={0} max={20000} onCommit={(lumens) => updateItem(item.id, { light: { ...light, lumens } })} />
      </div>
      <Slider label="Brightness" min={0} max={light.lumens > 3000 ? 20000 : 3000} step={10} value={light.lumens} valueText={`${Math.round(light.lumens)} lumens`}
        onChange={(lumens) => slide({ lumens })} onCommit={end} />
      <div className="light-row">
        <span>Colour temperature</span>
        <output>{Math.round(light.temperature)} K</output>
      </div>
      <Slider className="warmth" label="Colour temperature" min={2200} max={6500} step={100} value={light.temperature} valueText={`${Math.round(light.temperature)} kelvin`}
        onChange={(temperature) => slide({ temperature })} onCommit={end} />
    </section>
  );
}
