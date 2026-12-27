/** Loading, saving and restoring: everything that moves whole documents in or out. */
import { parseApartment } from '../apartment/validate';
import { AUTOSAVE_KEY, BACKUP_KEY, exportProject, parseProject, serialiseProject, type ProjectData } from '../lib/persist';
import { useStore } from '../store';
import { useUi } from './uiStore';

export const projectData = (): ProjectData | null => {
  const { apartment, items, imported, env } = useStore.getState();
  return apartment ? { apartment, items, imported, env } : null;
};

/** The current layout as it would be saved. */
export const currentText = () => { const data = projectData(); return data && serialiseProject(data); };

/** Opens a layout saved in this browser. False if it can't be read; nothing changes then. */
export async function openSaved(text: string, name: string) {
  const { project, errors, warnings } = await parseProject(text);
  if (!project) { useUi.getState().set({ report: { title: `Couldn't open ${name}`, intro: 'Nothing was changed.', errors, warnings: [] } }); return false; }
  const hints = new Set(parseApartment(project.apartment).warnings.map(String));
  const lost = warnings.filter((w) => !hints.has(w));
  const store = useStore.getState();
  store.set({ imported: project.imported, draggingAssetId: null });
  store.setEnv(project.env);
  store.loadApartment(project.apartment, project.items);
  useUi.getState().set(lost.length ? { report: { title: `Opened ${name}`, intro: 'You may want to check these.', errors: [], warnings: lost } } : { notice: `Opened "${name}".` });
  return true;
}

const fileName = (name: string) => name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'apartment';

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** False if no file could be written. */
export async function saveProject(): Promise<boolean> {
  const data = projectData();
  if (!data) return false;
  try {
    const { json, warnings } = await exportProject(data);
    download(`${fileName(data.apartment.name)}.project.json`, json);
    if (warnings.length)
      useUi.getState().set({ report: { title: 'Project saved', intro: 'The file was saved, with these limits.', errors: [], warnings } });
    else useUi.getState().set({ notice: 'Project saved to your downloads.' });
    return true;
  } catch {
    useUi.getState().set({ alert: "The project couldn't be saved. Reload the page and try again." });
    return false;
  }
}

export function exportApartment() {
  const { apartment } = useStore.getState();
  if (apartment) download(`${fileName(apartment.name)}.json`, JSON.stringify(apartment, null, 2));
}

/** Opens either kind of .json file: a project, or a bare apartment. */
export async function openText(text: string, name: string) {
  const ui = useUi.getState();
  const fail = (errors: string[], warnings: string[] = []) =>
    ui.set({ report: { title: `Couldn't open ${name}`, intro: 'Nothing was changed. Fix these in the file, then open it again.', errors, warnings } });
  const warn = (warnings: string[]) => {
    if (warnings.length)
      ui.set({ report: { title: `Opened ${name}`, intro: 'The file opened. You may want to check these.', errors: [], warnings } });
    else ui.set({ notice: `Opened ${name}.` });
  };

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    fail([`This isn't valid JSON: ${error instanceof Error ? error.message : 'it could not be read'}.`]);
    return;
  }

  if ((json as { format?: unknown } | null)?.format === 'apartment-visualizer-project') {
    const { project, errors, warnings } = await parseProject(text);
    if (!project) return fail(errors, warnings);
    const store = useStore.getState();
    store.set({ imported: project.imported, draggingAssetId: null });
    store.setEnv(project.env);
    store.loadApartment(project.apartment, project.items);
    ui.set({ layoutId: null });
    warn(warnings);
  } else {
    const { apartment, errors, warnings } = parseApartment(json);
    if (!apartment || errors.length) return fail(errors.map(String), warnings.map(String));
    useStore.getState().loadApartment(apartment);
    ui.set({ layoutId: null });
    warn(warnings.map(String));
  }
}

export async function openFile(file: File) {
  try {
    await openText(await file.text(), file.name);
  } catch {
    useUi.getState().set({ alert: `${file.name} couldn't be read.` });
  }
}

export const SAMPLES = [
  { name: '1900 Broadway studio', file: 'apartments/1900-broadway-studio-furnished.json' },
  { name: '1900 Broadway studio, empty', file: 'apartments/1900-broadway-studio.json' },
  { name: 'Demo one-bedroom', file: 'apartments/demo-furnished.json' },
] as const;

/** Opens a bundled file, either a project or a bare apartment. */
export async function loadSample(file: string) {
  useUi.getState().set({ layoutId: null });
  try {
    // BASE_URL keeps this working when the app is deployed under a sub-path.
    const response = await fetch(`${import.meta.env.BASE_URL}${file}`);
    if (!response.ok) throw new Error(String(response.status));
    const text = await response.text();
    const json = JSON.parse(text) as { format?: unknown } | null;
    const store = useStore.getState();
    store.set({ draggingAssetId: null });
    if (json?.format === 'apartment-visualizer-project') {
      const { project, errors } = await parseProject(text);
      if (!project) throw new Error(errors.join(' '));
      store.set({ imported: project.imported });
      store.setEnv(project.env);
      store.loadApartment(project.apartment, project.items);
    } else {
      const { apartment, errors } = parseApartment(json);
      if (!apartment || errors.length) throw new Error(errors.join(' '));
      store.loadApartment(apartment);
    }
  } catch {
    useUi.getState().set({ alert: "That sample couldn't be loaded. Check your connection, or open an apartment file from the menu." });
  }
}

/** From the menu: asks first if there are edits to lose. */
export function requestSample(sample: (typeof SAMPLES)[number]) {
  if (useStore.getState().past.length > 0) useUi.getState().set({ pendingSample: sample });
  else void loadSample(sample.file);
}

function autosave() {
  const data = projectData();
  if (!data) return;
  try {
    localStorage.setItem(AUTOSAVE_KEY, serialiseProject(data));
    if (useUi.getState().alert === STORAGE_FULL) useUi.getState().set({ alert: null });
  } catch {
    useUi.getState().set({ alert: STORAGE_FULL });
  }
}

const STORAGE_FULL = 'Your latest changes are not being saved: this browser\'s storage is full or blocked. Use "Save project" to keep them.';

async function restore() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(AUTOSAVE_KEY);
  } catch {
    useUi.getState().set({ alert: STORAGE_FULL });
  }
  if (saved) {
    const { project, errors, warnings } = await parseProject(saved);
    if (project) {
      const store = useStore.getState();
      store.set({ imported: project.imported });
      store.setEnv(project.env);
      store.loadApartment(project.apartment, project.items);
      // Modelling hints were shown when the apartment was opened; only repeat what was lost since.
      const hints = new Set(parseApartment(project.apartment).warnings.map(String));
      const lost = warnings.filter((w) => !hints.has(w));
      if (lost.length)
        useUi.getState().set({ report: { title: 'Restored your last session', intro: 'You may want to check these.', errors: [], warnings: lost } });
      return;
    }
    // Keep the unreadable copy so the demo's autosave doesn't destroy it.
    try {
      localStorage.setItem(BACKUP_KEY, saved);
    } catch {
      useUi.getState().set({ alert: STORAGE_FULL });
    }
    useUi.getState().set({
      report: { title: "Your last session couldn't be restored", intro: 'The sample studio is shown instead. A copy of the old session is kept in this browser.', errors, warnings },
    });
  }
  await loadSample(SAMPLES[0].file);
}

let restoring: Promise<void> | null = null;

/** Restores the last session, then autosaves. Returns the cleanup. */
export function startSession(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let unsubscribe = () => {};
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    autosave();
  };
  // Shared so React's double-run of effects restores only once.
  restoring ??= restore();
  void restoring.then(() => {
    if (stopped) return;
    unsubscribe = useStore.subscribe((s, p) => {
      if (s.apartment === p.apartment && s.items === p.items && s.imported === p.imported && s.env === p.env) return;
      clearTimeout(timer);
      timer = setTimeout(flush, 500);
    });
    autosave();
  });
  addEventListener('pagehide', flush);
  return () => {
    stopped = true;
    flush();
    unsubscribe();
    removeEventListener('pagehide', flush);
  };
}
