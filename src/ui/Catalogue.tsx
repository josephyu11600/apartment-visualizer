import { Archive, Armchair, BedDouble, Box, Flower2, LampFloor, LayoutGrid, Plus, Search, Table2, X, type LucideIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { ALL_CATEGORIES, PARAMETRIC } from '../catalog';
import type { Asset, Category } from '../catalog/types';
import { getThumbnail } from '../scene/thumbnails';
import { useStore } from '../store';
import { sizeLabel } from './format';
import { COARSE, PHONE, useMedia } from './media';
import { Tip } from './Tip';
import { useUi } from './uiStore';

const ICONS: Record<Category, LucideIcon> = {
  Seating: Armchair, Tables: Table2, Storage: Archive, Beds: BedDouble, Lighting: LampFloor, Decor: Flower2, Imported: Box,
};
const RAIL: [Category | '', string, LucideIcon][] = [
  ['', 'All furniture', LayoutGrid],
  ...ALL_CATEGORIES.map((c): [Category, string, LucideIcon] => [c, c, ICONS[c]]),
];

function Thumbnail({ asset }: { asset: Asset }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let live = true;
    getThumbnail(asset).then(
      (next) => live && setUrl(next),
      () => live && setUrl(undefined),
    );
    return () => {
      live = false;
    };
  }, [asset]);
  return <span className="thumb">{url && <img src={url} alt="" draggable={false} />}</span>;
}

export function Catalogue() {
  const imported = useStore((s) => s.imported);
  const active = useStore((s) => s.draggingAssetId);
  const set = useStore((s) => s.set);
  const open = useUi((s) => s.drawer === 'catalogue');
  const category = useUi((s) => s.category);
  const setUi = useUi((s) => s.set);
  const [query, setQuery] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  const phone = useMedia(PHONE);
  const touch = useMedia(COARSE);

  const words = query.trim().toLowerCase();
  const assets = [...PARAMETRIC, ...imported].filter(
    (a) => (!category || a.category === category) && a.name.toLowerCase().includes(words),
  );

  return (
    <>
      {!phone && <nav className="rail glass" aria-label="Furniture categories">
        {RAIL.map(([value, label, Icon]) => {
          const current = open && category === value;
          return (
            <Tip key={label} label={label} side="right">
              <button className="ib" aria-label={label} aria-pressed={current} onClick={() => setUi({ drawer: current ? null : 'catalogue', category: value })}>
                <Icon />
              </button>
            </Tip>
          );
        })}
      </nav>}
      <AnimatePresence>
        {open && (
          <motion.aside
            className={phone ? 'flyout glass bottom-sheet' : 'flyout glass'}
            aria-label="Catalogue"
            initial={phone ? { opacity: 0, y: 16 } : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={phone ? { opacity: 0, y: 16 } : { opacity: 0, x: -8 }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !active) {
                e.preventDefault();
                setUi({ drawer: null });
              }
            }}
          >
            {!phone && (
              <header>
                <h2>{category || 'All furniture'}</h2>
                <button className="ib small" aria-label="Hide the catalogue" title="Hide the catalogue" onClick={() => setUi({ drawer: null })}>
                  <X />
                </button>
              </header>
            )}
            <div className="search-row">
              <div className="search">
                <Search />
                <input type="search" enterKeyHint="search" placeholder="Search furniture" aria-label="Search furniture" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
              </div>
              {phone && (
                <button className="ib" aria-label="Close catalogue" onClick={() => setUi({ drawer: null })}>
                  <X />
                </button>
              )}
            </div>
            {phone && (
              <div className="chips" role="group" aria-label="Furniture categories">
                {RAIL.map(([value, label, Icon]) => (
                  <button key={label} aria-pressed={category === value} onClick={() => setUi({ category: value })}>
                    <Icon />
                    {value || 'All'}
                  </button>
                ))}
              </div>
            )}
            <div className="results">
              <ul>
                {assets.map((asset) => (
                  <li key={asset.id}>
                    <button
                      className="card"
                      draggable={!touch}
                      aria-pressed={active === asset.id}
                      title={touch ? undefined : 'Drag into the room, or click and then click in the room. Sizes are width × depth × height.'}
                      onClick={() => {
                        set({ draggingAssetId: active === asset.id ? null : asset.id });
                        if (phone) setUi({ drawer: null });
                      }}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-asset', asset.id);
                        e.dataTransfer.effectAllowed = 'copy';
                        set({ draggingAssetId: asset.id });
                      }}
                      onDragEnd={() => set({ draggingAssetId: null })}
                    >
                      <Thumbnail asset={asset} />
                      <span className="name">{asset.name}</span>
                      <span className="size">{sizeLabel(asset.dims)}</span>
                    </button>
                  </li>
                ))}
                {phone && (
                  <li>
                    <button className="card import" onClick={() => picker.current?.click()}>
                      <span className="thumb"><Plus /></span>
                      <span className="name">Import 3D model</span>
                      <span className="size">.glb file</span>
                    </button>
                  </li>
                )}
              </ul>
              {!assets.length && (
                <div className="empty">
                  <Search />
                  <strong>{words ? 'No matches' : 'Nothing here yet'}</strong>
                  <span>{words ? 'Try another word or category.' : 'Import a .glb model to add it here.'}</span>
                </div>
              )}
            </div>
            {!phone && (
            <footer>
              <button className="btn wide" onClick={() => picker.current?.click()}>
                <Plus />
                Import 3D model…
              </button>
            </footer>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
      <input
        ref={picker}
        type="file"
        accept=".glb,.gltf"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) setUi({ importFile: file });
        }}
      />
    </>
  );
}
