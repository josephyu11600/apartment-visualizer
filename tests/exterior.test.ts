import { describe, expect, it } from 'vitest';
import { Surroundings } from '../src/apartment/schema';
import { buildSurroundings, CLEARANCE, compressDistance } from '../src/scene/exteriorGeometry';
import { facadeMaps } from '../src/scene/exteriorTextures';

const view = Surroundings.parse({
  landmarks: [
    { bearing: 90, distance: 10, width: 20, height: 120, facade: 'grid', sign: { text: 'TEST' } },
    { bearing: 60, distance: 300, width: 80, depth: 20, height: 100, facade: 'vertical-fins' },
    { bearing: 120, distance: 300, width: 40, height: 100, facade: 'bands', roof: 'garden' },
  ],
  water: [{ bearings: [50, 110], distances: [450, 650] }],
  parks: [{ bearings: [40, 100], distances: [660, 900] }],
  hills: [{ bearings: [10, 150], distance: 6000, height: 400 }],
});
const site = { cx: 4, cz: 3, floorElevation: 90, northOffset: 80 };
const { layers, signs } = buildSurroundings(view, site);
const all = [...Object.values(layers), ...signs.map((s) => s.geometry)];

describe('surroundings', () => {
  it('stays within the triangle budget and has no broken vertices', () => {
    let triangles = 0;
    for (const g of all) {
      triangles += g.getAttribute('position').count / 3;
      for (const name of ['position', 'normal', 'uv', 'color']) expect((g.getAttribute(name).array as Float32Array).every(Number.isFinite)).toBe(true);
    }
    expect(triangles).toBeGreaterThan(20000);
    expect(triangles).toBeLessThan(300000);
    expect(signs).toHaveLength(1);
  });

  it('never enters the apartment and stays inside the far plane', () => {
    // The worst point of all, then one check: a check per point takes seconds.
    let farthest = 0, highest = -Infinity;
    for (const g of all) {
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const r = Math.hypot(p.getX(i) - site.cx, p.getZ(i) - site.cz);
        // Math.max passes NaN on, so a broken point still fails.
        farthest = Math.max(farthest, r);
        if (r < CLEARANCE - 15) highest = Math.max(highest, p.getY(i));
      }
    }
    expect(farthest).toBeLessThan(1700);
    // Only the ground far below may pass under the flat.
    expect(highest).toBeLessThan(-site.floorElevation + 15);
  });

  it('winds triangles to agree with their normals', () => {
    for (const key of ['grid', 'bands', 'fins', 'punched', 'water'] as const) {
      const p = layers[key].getAttribute('position'), n = layers[key].getAttribute('normal');
      let wrong = 0;
      for (let i = 0; i < p.count; i += 3) {
        const a = [p.getX(i), p.getY(i), p.getZ(i)];
        const u = [p.getX(i + 1) - a[0]!, p.getY(i + 1) - a[1]!, p.getZ(i + 1) - a[2]!];
        const v = [p.getX(i + 2) - a[0]!, p.getY(i + 2) - a[1]!, p.getZ(i + 2) - a[2]!];
        const dot = (u[1]! * v[2]! - u[2]! * v[1]!) * n.getX(i) + (u[2]! * v[0]! - u[0]! * v[2]!) * n.getY(i) + (u[0]! * v[1]! - u[1]! * v[0]!) * n.getZ(i);
        if (dot <= 0) wrong++;
      }
      expect(wrong, key).toBe(0);
    }
  });

  it('turns signs to face the apartment', () => {
    const p = signs[0]!.geometry.getAttribute('position'), n = signs[0]!.geometry.getAttribute('normal');
    const a = [p.getX(0), p.getY(0), p.getZ(0)], b = [p.getX(1), p.getY(1), p.getZ(1)], c = [p.getX(2), p.getY(2), p.getZ(2)];
    const u = b.map((v, i) => v - a[i]!), w = c.map((v, i) => v - a[i]!);
    const face = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    expect(face[0]! * n.getX(0) + face[2]! * n.getZ(0)).toBeGreaterThan(0);
    expect(n.getX(0) * (site.cx - a[0]!) + n.getZ(0) * (site.cz - a[2]!)).toBeGreaterThan(0);
  });

  it('compresses distance monotonically', () => {
    expect(compressDistance(300)).toBe(300);
    expect(compressDistance(6000)).toBeGreaterThan(compressDistance(3000));
    expect(compressDistance(20000)).toBeLessThanOrEqual(1600);
  });

  it('builds RGBA facade textures with lit windows', () => {
    const maps = facadeMaps('grid');
    for (const t of Object.values(maps)) expect(t.image.data!.length).toBe(t.image.width * t.image.height * 4);
    expect((maps.emissiveMap.image.data as Uint8Array).some((v, i) => i % 4 === 0 && v > 60)).toBe(true);
  });
});
