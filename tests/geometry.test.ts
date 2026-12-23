import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildFixture } from '../src/apartment/fixtures';
import { Fixture } from '../src/apartment/schema';
import { PARAMETRIC } from '../src/catalog/index';
import type { Dims } from '../src/catalog/types';
import { createMaterialLibrary } from '../src/materials/library';

/** The path tracer whites out on a single NaN or zero-length normal. */
function sound(group: THREE.Group, label: string) {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const name of ['position', 'normal', 'uv']) {
      const bad = (mesh.geometry.getAttribute(name).array as Float32Array).filter((v) => !Number.isFinite(v)).length;
      expect(bad, `${label} ${name}`).toBe(0);
    }
    const normal = mesh.geometry.getAttribute('normal');
    let short = 0;
    for (let i = 0; i < normal.count; i++) if (Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) < 0.9) short++;
    expect(short, `${label} zero normals`).toBe(0);
  });
}

describe('geometry is safe to path trace', () => {
  it.each(PARAMETRIC.map((a) => [a.id, a] as const))('%s', (id, asset) => {
    for (const s of [1, 0.8, 1.3]) sound(asset.build({ dims: asset.dims.map((v) => v * s) as Dims, lit: true }), `${id} ×${s}`);
  });

  // demo apartment sizes, plus typical ones for the types it does not use
  const sizes: Record<Fixture['type'], Dims> = {
    'base-cabinet': [2.3, 0.9, 0.62], 'wall-cabinet': [2.3, 0.75, 0.36], 'tall-cabinet': [0.6, 2.2, 0.6], island: [1.8, 0.9, 0.9],
    fridge: [0.7, 1.9, 0.7], oven: [0.6, 0.6, 0.56], cooktop: [0.58, 0.02, 0.51], sink: [0.6, 0.2, 0.45], dishwasher: [0.6, 0.85, 0.6],
    toilet: [0.38, 0.78, 0.67], vanity: [0.9, 0.85, 0.5], bathtub: [1.7, 0.56, 0.76], shower: [0.9, 2.1, 0.9], washer: [0.6, 0.85, 0.6],
    closet: [1.7, 2.3, 0.6], radiator: [1, 0.6, 0.1], box: [0.5, 0.4, 0.3],
    range: [0.76, 0.92, 0.66], microwave: [0.76, 0.43, 0.4], 'stacked-laundry': [0.6, 1.9, 0.65], 'lit-mirror': [0.9, 0.9, 0.04],
    'medicine-cabinet': [0.4, 0.65, 0.1], 'roller-shade': [1.2, 0.3, 0.09], 'air-grille': [0.4, 0.2, 0.015], 'light-strip': [1.5, 0.012, 0.03],
    'wire-shelf': [1.5, 0.3, 0.32], 'curtain-rod': [1.5, 0.06, 0.18],
  };
  const library = createMaterialLibrary({ size: 32 });
  it.each(Fixture.shape.type.options)('%s fixture', (type) => {
    for (const s of [1, 0.7, 1.4]) {
      const size = sizes[type].map((v) => v * s);
      sound(buildFixture(Fixture.parse({ id: type, type, position: [0, 0], size }), library), `${type} ×${s}`);
    }
  });
});
