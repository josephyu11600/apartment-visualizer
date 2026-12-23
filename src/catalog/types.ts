import type * as THREE from 'three';

/** Where an asset attaches when dropped. */
export type Mount = 'floor' | 'wall' | 'ceiling' | 'surface';
export type Category = 'Seating' | 'Tables' | 'Storage' | 'Beds' | 'Lighting' | 'Decor' | 'Imported';
/** [width (x), height (y), depth (z)] in metres. */
export type Dims = [number, number, number];

export interface LightSpec {
  kind: 'point' | 'spot';
  /** Emitter position in asset space for default dims. Scaled with dims. */
  offset: [number, number, number];
  lumens: number;
  /** Kelvin */
  temperature: number;
  /** spot: full cone, degrees. Spots aim straight down. */
  angle?: number;
  /** The bulb sits in an opaque shade: live mode uses a soft cone, photo mode the real bulb and shade. */
  shaded?: boolean;
}

interface AssetBase {
  id: string;
  name: string;
  category: Category;
  dims: Dims;
  mount: Mount;
  /** Default height of the asset's origin for wall mounts. */
  mountHeight?: number;
  light?: LightSpec;
  /** False for rugs etc. that other furniture may overlap. */
  solid?: boolean;
}

export interface BuildOptions {
  dims: Dims;
  /** Main colour chosen by the user, if any. */
  color?: string;
  /** Lamps: whether the bulb glows, and its colour. */
  lit?: boolean;
  temperature?: number;
}

/**
 * Asset space: metres, +y up, front faces +z, centred on x/z.
 * floor/surface: y = 0 at the bottom. ceiling: y = 0 at the TOP (body hangs into -y).
 * wall: y = 0 at the vertical centre and z = 0 at the BACK (body extends to +z).
 */
export interface ParametricAsset extends AssetBase {
  source: 'parametric';
  colors?: string[];
  build(options: BuildOptions): THREE.Group;
}

/** Provenance for models that come from a retailer; `provider` keeps IKEA import pluggable. */
export interface ProductSource {
  provider: 'ikea' | 'other';
  url?: string;
  articleNumber?: string;
}

export interface ImportedAsset extends AssetBase {
  source: 'imported';
  /** Key of the GLB blob in IndexedDB. */
  blobKey: string;
  /** Size of the file's own bounding box, in file units, before any scaling. */
  rawSize: Dims;
  product?: ProductSource;
}

export type Asset = ParametricAsset | ImportedAsset;

export interface PlacedItem {
  id: string;
  assetId: string;
  position: [number, number, number];
  /** Radians about +y. */
  rotation: number;
  dims: Dims;
  /** Radians tipped about the item's own x (forward/back), then z (sideways). Missing: upright. */
  tilt?: [x: number, z: number];
  color?: string;
  light?: { on: boolean; lumens: number; temperature: number };
  locked?: boolean;
}
