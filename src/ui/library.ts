/** The apartments and plans kept in this browser, and moving between them. The open plan is saved as it changes. */
import { create } from 'zustand';
import type { Apartment } from '../apartment/schema';
import { parseApartment } from '../apartment/validate';
import { adopt, browserStore, entryFor, freeName, latestPlan, match, newKey, plansOf, put, type Library, type SavedApartment, type SavedPlan } from '../lib/library';
import { parseProject, serialiseProject, type ProjectData } from '../lib/persist';
import { useStore } from '../store';
import { useUi } from './uiStore';

/** Bundled apartments. `apartment` is the name inside the file; the plan shows one way to furnish it. */
export const SAMPLES = [
  { id: 'broadway', name: '1900 Broadway studio', apartment: '1900 Broadway, studio T6', file: 'apartments/1900-broadway-studio-furnished.json' },
  { id: 'demo', name: 'Demo one-bedroom', apartment: 'Demo one-bedroom', file: 'apartments/demo-furnished.json' },
] as const;
export type Sample = (typeof SAMPLES)[number];

interface LibraryState extends Library { apartmentId: string | null; planId: string | null }
export const useLibrary = create<LibraryState>()(() => ({ apartments: [], plans: [], apartmentId: null, planId: null }));
if (import.meta.env?.DEV && typeof window !== 'undefined') Object.assign(window, { useLibrary });

const FAILED = 'This browser won\'t store your plans, so they last only until you close this tab. Use "Save project file" to keep them.';
const stored = (write: Promise<void>) => write.catch(() => useUi.getState().set({ alert: FAILED }));
// Changed here first, then in the browser's store: if that fails, this tab still has everything.
const keepApartment = (entry: SavedApartment) => { useLibrary.setState((s) => ({ apartments: put(s.apartments, entry) })); return stored(browserStore.apartments((all) => put(all, entry))); };
const keepPlan = (entry: SavedPlan) => { useLibrary.setState((s) => ({ plans: put(s.plans, entry) })); return stored(browserStore.plans((all) => put(all, entry))); };

export const projectData = (): ProjectData | null => {
  const { apartment, items, imported, env } = useStore.getState();
  return apartment ? { apartment, items, imported, env } : null;
};

/** A small picture of the view on screen. */
function snapshot() {
  const view = document.querySelector<HTMLCanvasElement>('.stage canvas');
  if (!view?.width || !document.querySelector('.curtain.open')) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = 192; canvas.height = 144;
  const scale = Math.max(canvas.width / view.width, canvas.height / view.height), w = view.width * scale, h = view.height * scale;
  canvas.getContext('2d')!.drawImage(view, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  return canvas.toDataURL('image/jpeg', 0.75);
}

/** The user's own work, without the catalogue of imported models, which plans share. */
const work = ({ apartment, items, env }: Pick<ProjectData, 'apartment' | 'items' | 'env'>) => JSON.stringify([apartment, items, env]);

/** Writes the open plan, if it has changed. */
export async function savePlan(withPicture = false) {
  const project = projectData(), { plans, planId } = useLibrary.getState();
  const plan = plans.find((p) => p.id === planId);
  if (!project || !plan) return;
  const data = serialiseProject(project), changed = data !== plan.data;
  const picture = (withPicture ? snapshot() : undefined) ?? plan.picture;
  if (!changed && picture === plan.picture) return;
  const edited = changed && work(project) !== work(JSON.parse(plan.data) as ProjectData);
  await keepPlan({ ...plan, data, picture, savedAt: edited ? Date.now() : plan.savedAt });
}

/** Puts a plan on screen. The ids change in the same breath as the scene, so a save can never mix two plans. */
function show(apartmentId: string, planId: string, project: ProjectData) {
  // Catches anything done since the switch began.
  void savePlan();
  const store = useStore.getState(), open = store.apartment;
  // The same walls keep their light, so changing between plans of one apartment is instant.
  const apartment = open && JSON.stringify(open) === JSON.stringify(project.apartment) ? open : project.apartment;
  const ids = new Set(project.imported.map((a) => a.id));
  useLibrary.setState({ apartmentId, planId });
  // Imported furniture stays in the catalogue, whichever plan it was first added to.
  store.set({ imported: [...project.imported, ...store.imported.filter((a) => !ids.has(a.id))], draggingAssetId: null });
  store.setEnv(project.env);
  store.loadApartment(apartment, project.items);
}

/** Puts the session of an earlier visit on screen, and finds or makes the plan it belongs to. */
export async function resume(project: ProjectData, ids: { apartmentId?: string; planId?: string } | undefined, legacyId: string | null) {
  const library = useLibrary.getState();
  const plan = library.plans.find((p) => p.id === ids?.planId);
  if (plan && library.apartments.some((a) => a.id === plan.apartmentId)) return show(plan.apartmentId, plan.id, project);
  const sample = SAMPLES.find((s) => s.apartment === project.apartment.name && !library.apartments.some((a) => a.sample === s.id));
  const home = match(library.apartments, project.apartment).same ?? entryFor(project.apartment, library.apartments.map((a) => a.name), sample?.id);
  if (!library.apartments.includes(home)) await keepApartment(home);
  const data = serialiseProject(project), own = plansOf(library, home.id);
  const before = own.find((p) => p.data === data);
  if (before) return show(home.id, before.id, project);
  // A layout used to be saved by hand. What was changed since goes in a plan of its own, and the saved one stays as it was.
  const legacy = own.find((p) => p.id === legacyId);
  const entry: SavedPlan = { id: newKey(), apartmentId: home.id, name: freeName(legacy ? `${legacy.name}, latest changes` : 'Plan 1', own.map((p) => p.name)), savedAt: Date.now(), data };
  await keepPlan(entry);
  show(home.id, entry.id, project);
}

export async function loadLibrary() {
  try {
    const { changed, ...library } = adopt(await browserStore.read(), [...SAMPLES]);
    useLibrary.setState(library);
    if (!changed) return;
    await browserStore.apartments((all) => library.apartments.reduce(put, all));
    // Only adds the missing apartment: anything that couldn't be read is left as it is.
    await browserStore.plans((all) => all.map((p) => library.plans.find((q) => q.id === p.id) ?? p));
  } catch { useUi.getState().set({ alert: FAILED }); }
}

/** False if it can't be read; nothing changes then. */
export async function openPlan(id: string): Promise<boolean> {
  const { plans, apartments, planId } = useLibrary.getState();
  const plan = plans.find((p) => p.id === id);
  if (!plan || id === planId) return !!plan;
  const { project, errors, warnings } = await parseProject(plan.data);
  if (!project) { useUi.getState().set({ report: { title: `Couldn't open ${plan.name}`, intro: 'Nothing was changed.', errors, warnings: [] } }); return false; }
  const walls = apartments.find((a) => a.id === plan.apartmentId);
  const apartment = (walls && parseApartment(JSON.parse(walls.data)).apartment) ?? project.apartment;
  await savePlan(true);
  show(plan.apartmentId, plan.id, { ...project, apartment });
  void keepPlan({ ...plan, usedAt: Date.now() });
  const hints = new Set(parseApartment(project.apartment).warnings.map(String)), lost = warnings.filter((w) => !hints.has(w));
  if (lost.length) useUi.getState().set({ report: { title: `Opened ${plan.name}`, intro: 'You may want to check these.', errors: [], warnings: lost } });
  return true;
}

/** Adds a plan to an apartment and opens it. */
async function start(apartmentId: string, name: string, project: ProjectData) {
  await savePlan(true);
  const taken = plansOf(useLibrary.getState(), apartmentId).map((p) => p.name);
  const entry: SavedPlan = { id: newKey(), apartmentId, name: freeName(name, taken), savedAt: Date.now(), usedAt: Date.now(), data: serialiseProject(project) };
  await keepPlan(entry);
  show(apartmentId, entry.id, project);
  return entry;
}

/** A further plan for the open apartment: a copy of the one on screen, or unfurnished. */
export async function newPlan(name: string, empty: boolean) {
  const project = projectData(), { apartmentId, plans } = useLibrary.getState();
  if (!project || !apartmentId) return;
  const fallback = `Plan ${plans.filter((p) => p.apartmentId === apartmentId).length + 1}`;
  const entry = await start(apartmentId, name.trim() || fallback, empty ? { ...project, items: [] } : project);
  useUi.getState().set({ notice: `Now on "${entry.name}". It saves by itself.` });
}

const blank = (apartment: Apartment): ProjectData => ({ apartment, items: [], imported: [], env: useStore.getState().env });

export async function openApartment(id: string) {
  const library = useLibrary.getState(), entry = library.apartments.find((a) => a.id === id);
  if (!entry || id === library.apartmentId) return;
  const plan = latestPlan(library, id);
  if (plan) return void (await openPlan(plan.id));
  const { apartment } = parseApartment(JSON.parse(entry.data));
  if (apartment) await start(id, 'Plan 1', blank(apartment));
}

export interface Arrival { apartment: Apartment; /** The furnishing that came with it, from a project file. */ plan?: { name: string; project: ProjectData }; namesake?: SavedApartment }

/** Takes in an opened file. Returns false if the user has to say first whether it replaces an apartment of the same name. */
export async function addApartment(arrival: Arrival, answer?: 'update' | 'separate'): Promise<boolean> {
  const { apartment, plan } = arrival, { apartments } = useLibrary.getState(), { same, namesake } = match(apartments, apartment);
  if (namesake && !answer) { useUi.getState().set({ arrival: { ...arrival, namesake } }); return false; }
  const home = same ?? (namesake && answer === 'update' ? { ...namesake, data: JSON.stringify(apartment) } : entryFor(apartment, apartments.map((a) => a.name)));
  if (home !== same) await keepApartment(home);
  if (plan) await start(home.id, plan.name, plan.project);
  else {
    const library = useLibrary.getState(), latest = latestPlan(library, home.id);
    if (library.apartmentId !== home.id) await (latest ? openPlan(latest.id) : start(home.id, 'Plan 1', blank(apartment)));
    // Already open: only its walls may have changed.
    else if (home !== same) show(home.id, library.planId!, { ...projectData()!, apartment });
  }
  return true;
}

/** Opens a bundled apartment, with an example plan the first time. */
export async function openSample(sample: Sample) {
  const existing = useLibrary.getState().apartments.find((a) => a.sample === sample.id);
  if (existing) return openApartment(existing.id);
  try {
    // BASE_URL keeps this working when the app is deployed under a sub-path.
    const response = await fetch(`${import.meta.env.BASE_URL}${sample.file}`);
    if (!response.ok) throw new Error(String(response.status));
    const { project, errors } = await parseProject(await response.text());
    if (!project) throw new Error(errors.join(' '));
    const { apartments } = useLibrary.getState(), same = match(apartments, project.apartment).same;
    const home = same ? { ...same, sample: sample.id } : entryFor(project.apartment, apartments.map((a) => a.name), sample.id);
    await keepApartment(home);
    await start(home.id, 'Example', project);
  } catch {
    useUi.getState().set({ alert: "That sample couldn't be loaded. Check your connection, or add an apartment file from the menu." });
  }
}

export function renamePlan(id: string, name: string) {
  const { plans } = useLibrary.getState(), plan = plans.find((p) => p.id === id);
  if (!plan || !name.trim() || name.trim() === plan.name) return;
  void keepPlan({ ...plan, name: freeName(name.trim(), plans.filter((p) => p.apartmentId === plan.apartmentId && p.id !== id).map((p) => p.name)) });
}

/** Deleting the open plan moves on to another one of the same apartment, or an empty one. */
export async function deletePlan(id: string) {
  const library = useLibrary.getState(), plan = library.plans.find((p) => p.id === id), project = projectData();
  if (!plan) return;
  const drop = (all: SavedPlan[]) => all.filter((p) => p.id !== id);
  if (id === library.planId && project) {
    const next = latestPlan({ ...library, plans: drop(library.plans) }, plan.apartmentId);
    if (!(next && await openPlan(next.id))) await start(plan.apartmentId, 'Plan 1', { ...project, items: [] });
  }
  useLibrary.setState((s) => ({ plans: drop(s.plans) }));
  await stored(browserStore.plans(drop));
}

/** Deletes an apartment with all its plans. The open one can't be: switch first. */
export async function deleteApartment(id: string) {
  if (id === useLibrary.getState().apartmentId) return;
  const plans = (all: SavedPlan[]) => all.filter((p) => p.apartmentId !== id), apartments = (all: SavedApartment[]) => all.filter((a) => a.id !== id);
  useLibrary.setState((s) => ({ plans: plans(s.plans), apartments: apartments(s.apartments) }));
  await stored(browserStore.plans(plans).then(() => browserStore.apartments(apartments)));
}
