/** Loading, saving and restoring: everything that moves whole documents in or out. */
import { parseApartment } from '../apartment/validate';
import { AUTOSAVE_KEY, BACKUP_KEY, exportProject, parseProject, serialiseProject } from '../lib/persist';
import { useStore } from '../store';
import { addApartment, loadLibrary, openApartment, openSample, projectData, resume, SAMPLES, savePlan, useLibrary } from './library';
import { useUi } from './uiStore';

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

  // The apartment joins the list in the menu. If one of the same name is there, the user decides first (see ApartmentConfirm.tsx).
  if ((json as { format?: unknown } | null)?.format === 'apartment-visualizer-project') {
    const { project, errors, warnings } = await parseProject(text);
    if (!project) return fail(errors, warnings);
    if (await addApartment({ apartment: project.apartment, plan: { name: planName(name), project } })) warn(warnings);
  } else {
    const { apartment, errors, warnings } = parseApartment(json);
    if (!apartment || errors.length) return fail(errors.map(String), warnings.map(String));
    if (await addApartment({ apartment })) warn(warnings.map(String));
  }
}

/** "My flat.project.json" → "My flat" */
const planName = (file: string) => file.replace(/(\.project)?\.json$/i, '').slice(0, 60) || 'Plan 1';

export async function openFile(file: File) {
  try {
    await openText(await file.text(), file.name);
  } catch {
    useUi.getState().set({ alert: `${file.name} couldn't be read.` });
  }
}

function autosave() {
  const data = projectData();
  if (!data) return;
  try {
    // Kept twice: here at once, even while the page closes, and in its plan. The ids travel along, so the two can't be mixed up.
    const { apartmentId, planId } = useLibrary.getState();
    localStorage.setItem(AUTOSAVE_KEY, serialiseProject(data, { library: { apartmentId, planId } }));
    if (useUi.getState().alert === STORAGE_FULL) useUi.getState().set({ alert: null });
  } catch {
    useUi.getState().set({ alert: STORAGE_FULL });
  }
  void savePlan();
}

const STORAGE_FULL = 'Your latest changes are not being saved: this browser\'s storage is full or blocked. Use "Save project" to keep them.';

/** The saved layout last worked on, in versions before plans. */
const LEGACY_KEY = 'apartment-visualizer:layout';

async function restore() {
  await loadLibrary();
  let legacy: string | null = null;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(AUTOSAVE_KEY);
    legacy = localStorage.getItem(LEGACY_KEY);
  } catch {
    useUi.getState().set({ alert: STORAGE_FULL });
  }
  if (saved) {
    const { project, errors, warnings } = await parseProject(saved);
    if (project) {
      await resume(project, (JSON.parse(saved) as { library?: { apartmentId?: string; planId?: string } }).library, legacy);
      try { localStorage.removeItem(LEGACY_KEY); } catch { /* It is only read once more. */ }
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
  const { apartments } = useLibrary.getState();
  if (!saved && apartments[0]) await openApartment(apartments[0].id);
  else await openSample(SAMPLES[0]);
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
