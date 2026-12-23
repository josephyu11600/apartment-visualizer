import type * as THREE from 'three';
import type { FloorMaterial, SurfaceMaterial } from '../apartment/schema';

/**
 * Every tiling texture repeats over a real-world size; meshes carry UVs in METRES
 * and the texture's `repeat` is 1/size, so a plank is the right width on any floor.
 */
export interface MaterialLibrary {
  floor(kind: FloorMaterial, color?: string): THREE.MeshPhysicalMaterial;
  surface(kind: SurfaceMaterial, color?: string): THREE.MeshPhysicalMaterial;
}
