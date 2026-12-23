/** Project files and autosave. A project is the apartment plus everything placed in it. */
import { get as idbGet, set as idbSet } from 'idb-keyval';
import { z } from 'zod';
import type { Apartment } from '../apartment/schema';
import { parseApartment } from '../apartment/validate';
import { getAsset } from '../catalog';
import type { ImportedAsset, PlacedItem } from '../catalog/types';
import type { Environment } from '../store';

export const PROJECT_FORMAT = 'apartment-visualizer-project';
export const AUTOSAVE_KEY = 'apartment-visualizer:project';
export const BACKUP_KEY = 'apartment-visualizer:project-backup';
export const EMBED_LIMIT = 50 * 1024 * 1024;

export interface ProjectData {
  apartment: Apartment;
  items: PlacedItem[];
  imported: ImportedAsset[];
  env: Environment;
}

export interface BlobStore {
  get(key: string): Promise<Blob | undefined>;
  put(key: string, blob: Blob): Promise<void>;
}

const indexedDb: BlobStore = {
  get: (key) => idbGet<Blob>(key),
  put: (key, blob) => idbSet(key, blob),
};

const num = z.number().finite();
const triple = z.tuple([num, num, num]);
const size = z.tuple([num.positive(), num.positive(), num.positive()]);

const ItemSchema = z.object({
  id: z.string().min(1),
  assetId: z.string().min(1),
  position: triple,
  rotation: num,
  dims: size,
  // A damaged tilt is not worth losing the item over: it just stands up.
  tilt: z.tuple([num, num]).optional().catch(undefined),
  color: z.string().optional(),
  light: z.object({ on: z.boolean(), lumens: num.min(0), temperature: num.positive() }).optional(),
  locked: z.boolean().optional(),
});

const ImportedSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  category: z.enum(['Seating', 'Tables', 'Storage', 'Beds', 'Lighting', 'Decor', 'Imported']),
  dims: size,
  mount: z.enum(['floor', 'wall', 'ceiling', 'surface']),
  mountHeight: num.optional(),
  light: z
    .object({ kind: z.enum(['point', 'spot']), offset: triple, lumens: num, temperature: num, angle: num.optional() })
    .optional(),
  solid: z.boolean().optional(),
  source: z.literal('imported'),
  blobKey: z.string().min(1),
  rawSize: triple,
  product: z
    .object({ provider: z.enum(['ikea', 'other']), url: z.string().optional(), articleNumber: z.string().optional() })
    .optional(),
});

const EnvSchema = z.object({
  time: num.min(0).max(24).catch(15),
  day: num.int().min(1).max(365).catch(172),
  weather: z.enum(['clear', 'hazy', 'overcast']).catch('clear'),
  exposure: num.min(-3).max(3).catch(0),
  lampsOn: z.boolean().catch(true),
});

const FileSchema = z.object({
  format: z.literal(PROJECT_FORMAT),
  version: z.literal(1),
  apartment: z.unknown(),
  items: z.array(z.unknown()).default([]),
  imported: z.array(z.unknown()).default([]),
  env: z.unknown().optional(),
  /** Imported model files, base64, keyed by blobKey. */
  models: z.record(z.string(), z.object({ type: z.string(), data: z.string() })).optional(),
  modelsOmitted: z.boolean().optional(),
});

/** The project as JSON without model files: small enough for localStorage. */
export function serialiseProject(data: ProjectData, extra: object = {}): string {
  const { apartment, items, imported, env } = data;
  return JSON.stringify({ format: PROJECT_FORMAT, version: 1, apartment, items, imported, env, ...extra });
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(data: string, type: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** A self-contained project file: model files are embedded when they total under the limit. */
export async function exportProject(
  data: ProjectData,
  blobs: BlobStore = indexedDb,
  limit = EMBED_LIMIT,
): Promise<{ json: string; warnings: string[] }> {
  const found: [ImportedAsset, Blob][] = [];
  const warnings: string[] = [];
  for (const asset of data.imported) {
    const blob = await blobs.get(asset.blobKey);
    if (blob) found.push([asset, blob]);
    else warnings.push(`The model file for "${asset.name}" is missing, so it isn't in this project file.`);
  }
  if (found.reduce((sum, [, blob]) => sum + blob.size, 0) >= limit) {
    warnings.push(
      "The imported 3D models are too large to put in the project file, so they're not included. To use this project on another computer, add the .glb files there again.",
    );
    return { json: serialiseProject(data, { modelsOmitted: true }), warnings };
  }
  const models: Record<string, { type: string; data: string }> = {};
  for (const [asset, blob] of found) models[asset.blobKey] = { type: blob.type, data: await toBase64(blob) };
  return { json: serialiseProject(data, { models }), warnings };
}

export interface ParsedProject {
  project?: ProjectData;
  errors: string[];
  warnings: string[];
}

const issue = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ');

/** Validates a project file and puts any embedded model files into the blob store. */
export async function parseProject(text: string, blobs: BlobStore = indexedDb): Promise<ParsedProject> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { errors: ["This file isn't readable JSON. It may be cut off or not a project file."], warnings: [] };
  }
  const file = FileSchema.safeParse(json);
  if (!file.success) {
    return {
      errors: [`This isn't a project file this app can open. Pick a file made with "Save project". (${issue(file.error)})`],
      warnings: [],
    };
  }
  const checked = parseApartment(file.data.apartment);
  if (!checked.apartment || checked.errors.length) {
    return { errors: checked.errors.map(String), warnings: checked.warnings.map(String) };
  }
  const warnings = checked.warnings.map(String);

  const imported: ImportedAsset[] = [];
  for (const raw of file.data.imported) {
    const result = ImportedSchema.safeParse(raw);
    if (result.success) imported.push(result.data);
    else warnings.push(`One imported model was damaged and has been left out. (${issue(result.error)})`);
  }

  const items: PlacedItem[] = [];
  for (const raw of file.data.items) {
    const result = ItemSchema.safeParse(raw);
    if (!result.success) warnings.push(`One item was damaged and has been left out. (${issue(result.error)})`);
    else if (!getAsset(result.data.assetId, imported))
      warnings.push(`An item was left out because its model "${result.data.assetId}" isn't in the catalogue.`);
    else items.push(result.data);
  }

  for (const asset of imported) {
    try {
      const embedded = file.data.models?.[asset.blobKey];
      if (embedded) await blobs.put(asset.blobKey, fromBase64(embedded.data, embedded.type));
      else if (!(await blobs.get(asset.blobKey)))
        warnings.push(`The model file for "${asset.name}" isn't on this computer. Import its .glb file again.`);
    } catch {
      warnings.push(`The model file for "${asset.name}" couldn't be stored in this browser.`);
    }
  }

  const env = EnvSchema.parse(typeof file.data.env === 'object' && file.data.env ? file.data.env : {});
  return { project: { apartment: checked.apartment, items, imported, env }, errors: [], warnings };
}
