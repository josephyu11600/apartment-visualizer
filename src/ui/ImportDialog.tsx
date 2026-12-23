import { Switch } from '@base-ui/react/switch';
import { del } from 'idb-keyval';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ALL_CATEGORIES, importModel, providerFor, type ImportResult } from '../catalog';
import type { Category, Dims, Mount, ProductSource } from '../catalog/types';
import { useStore } from '../store';
import { Dialog } from './Dialog';
import { parseNumber } from './format';
import { Select } from './Select';
import { useUi } from './uiStore';

const MOUNTS: [Mount, string][] = [['floor', 'On the floor'], ['wall', 'On a wall'], ['ceiling', 'From the ceiling'], ['surface', 'On a table or shelf']];
const AXES = [[0, 'Width'], [2, 'Depth'], [1, 'Height']] as const;
const toCm = (metres: number) => String(Math.round(metres * 1000) / 10);

export function ImportDialog() {
  const file = useUi((s) => s.importFile);
  return file ? <ImportForm key={`${file.name}-${file.size}-${file.lastModified}`} file={file} /> : null;
}

function ImportForm({ file }: { file: File }) {
  const [result, setResult] = useState<ImportResult>();
  const [error, setError] = useState<string>();
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [category, setCategory] = useState<Category>('Imported');
  const [mount, setMount] = useState<Mount>('floor');
  const [size, setSize] = useState(['', '', '']);
  const [keep, setKeep] = useState(true);
  const started = useRef<Promise<ImportResult>>(undefined);

  useEffect(() => {
    let live = true;
    // Reused if the effect runs twice, so the file is only stored once.
    started.current ??= importModel(file);
    started.current.then(
      (next) => {
        if (!live) return;
        setResult(next);
        setName(next.asset.name);
        setSize(next.suggestedDims.map(toCm));
      },
      (reason) => live && setError(reason instanceof Error ? reason.message : String(reason)),
    );
    return () => {
      live = false;
    };
  }, [file]);

  const close = () => useUi.getState().set({ importFile: null });
  const cancel = () => {
    // importModel already stored the file; don't keep one nobody asked for.
    void started.current?.then((r) => del(r.asset.blobKey)).catch(() => {});
    close();
  };

  const provider = providerFor(link);
  const described = provider?.describe(link);
  const dims = size.map((text) => (parseNumber(text) ?? 0) / 100) as Dims;
  const valid = name.trim() !== '' && dims.every((d) => d >= 0.001 && d <= 20);

  const changeSize = (axis: number, text: string) => {
    const next = [...size];
    next[axis] = text;
    const value = parseNumber(text);
    const base = result?.suggestedDims;
    if (keep && base && value && value > 0) {
      const scale = value / 100 / base[axis]!;
      base.forEach((d, i) => {
        if (i !== axis) next[i] = toCm(d * scale);
      });
    }
    setSize(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!result || !valid) return;
    const url = link.trim();
    const product: ProductSource | undefined = url
      ? { provider: provider?.id ?? 'other', url, articleNumber: described?.articleNumber }
      : undefined;
    useStore.getState().addImported({
      ...result.asset,
      name: name.trim(),
      category,
      mount,
      mountHeight: mount === 'wall' ? 1.4 : undefined,
      dims,
      product,
    });
    useUi.getState().set({ notice: `${name.trim()} is in the catalogue.`, drawer: 'catalogue', category: '' });
    close();
  };

  return (
    <Dialog title="Import 3D model" onClose={cancel}>
      <form onSubmit={submit}>
        <p className="file">{file.name}</p>
        {error && <p className="problem" role="alert">{error}</p>}
        {!result && !error && <p role="status">Reading the model…</p>}
        {result && (
          <>
            {result.warnings.length > 0 && (
              <ul className="problem">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            )}
            <label className="field">
              <span>Name</span>
              <input autoFocus={!matchMedia('(pointer: coarse)').matches} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>Product link (optional)</span>
              <input
                value={link}
                placeholder="https://www.ikea.com/…/p/…"
                onChange={(e) => setLink(e.target.value)}
                onBlur={() => {
                  if (described?.name && name === result.asset.name) setName(described.name);
                }}
              />
            </label>
            <p className="help">
              {described?.articleNumber ? `Article number ${described.articleNumber}. ` : link.trim() ? 'No article number found in this link. ' : ''}
              A link alone doesn't fetch the model yet; add the .glb file.
            </p>
            <div className="row">
              <Select label="Category" value={category} options={ALL_CATEGORIES.map((c) => [c, c] as const)} onChange={setCategory} />
              <Select label="Where it goes" value={mount} options={MOUNTS} onChange={setMount} />
            </div>
            <div className="row">
              {AXES.map(([axis, label]) => (
                <label className="field" key={axis}>
                  <span>{label} (cm)</span>
                  <input inputMode="decimal" value={size[axis]} onChange={(e) => changeSize(axis, e.target.value)} />
                </label>
              ))}
            </div>
            <label className="check">
              <Switch.Root className="switch" checked={keep} onCheckedChange={setKeep}>
                <Switch.Thumb className="switch-thumb" />
              </Switch.Root>
              Keep proportions
            </label>
          </>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={cancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!result || !valid}>Add to catalogue</button>
        </div>
      </form>
    </Dialog>
  );
}
