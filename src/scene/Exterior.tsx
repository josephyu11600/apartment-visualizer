import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Apartment, Surroundings } from '../apartment/schema';
import { buildSurroundings, HAZE, type Layer } from './exteriorGeometry';
import { FACADE_STYLES, facadeMaps, random, rippleMap, signMaps } from './exteriorTextures';
import { sceneRefs } from './refs';
import type { SkyState } from './sun';

/** One facade tile = 4 bays × 4 storeys (12 × 12.8 m). */
function facade(wall: [number, number, number], seed: number) {
  const size = 256, rnd = random(seed);
  const albedo = new Uint8Array(size * size * 4), glow = new Uint8Array(size * size * 4);
  const lit = Array.from({ length: 16 }, () => (rnd() < 0.38 ? 0.35 + 0.65 * rnd() : 0));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4, u = (x % 64) / 64, v = (y % 64) / 64;
    const window = u > 0.24 && u < 0.76 && v > 0.28 && v < 0.82;
    const mullion = window && (Math.abs(u - 0.5) < 0.02 || Math.abs(v - 0.55) < 0.015);
    const sill = u > 0.2 && u < 0.8 && v > 0.23 && v <= 0.28;
    const n = 0.93 + 0.07 * rnd();
    const c = window && !mullion ? [44, 52, 60] : sill || mullion ? [205, 203, 196] : wall.map((k) => k * n * (v < 0.04 ? 0.86 : 1));
    albedo.set([c[0]!, c[1]!, c[2]!, 255], o);
    const l = window && !mullion ? lit[Math.floor(y / 64) * 4 + Math.floor(x / 64)]! : 0;
    glow.set([255 * l, 205 * l, 140 * l, 255], o);
  }
  return [albedo, glow].map((data) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 8;
    t.repeat.set(1 / 12, 1 / 12.8);
    t.needsUpdate = true;
    return t;
  }) as [THREE.DataTexture, THREE.DataTexture];
}

/** A plain city block so windows look out onto something at the right height and distance. */
function CityBlock({ apartment }: { apartment: Apartment }) {
  const { group, materials, all } = useMemo(() => {
    const rnd = random(11);
    const base = -apartment.site.floorElevation;
    const xs = apartment.walls.flatMap((w) => [w.start[0], w.end[0]]), zs = apartment.walls.flatMap((w) => [w.start[1], w.end[1]]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const materials = ([[176, 160, 142], [150, 98, 78], [190, 188, 182]] as Array<[number, number, number]>).map((c, i) => {
      const [map, emissiveMap] = facade(c, i + 1);
      return new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.85 });
    });
    const lots: THREE.BufferGeometry[][] = materials.map(() => []);
    for (let ix = -5; ix <= 5; ix++) for (let iz = -5; iz <= 5; iz++) {
      const x = ix * 27 + (rnd() - 0.5) * 3, z = iz * 27 + (rnd() - 0.5) * 3;
      if (Math.hypot(x, z) < 26 || rnd() < 0.1) continue;
      const w = 15 + rnd() * 7, d = 15 + rnd() * 7;
      const storeys = 3 + Math.floor(rnd() * rnd() * 14), h = storeys * 3.2;
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv');
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, 0.5, 0.3);
        else uv.setXY(i, (Math.abs(n.getX(i)) > 0.5 ? p.getZ(i) : p.getX(i)) + 40, p.getY(i) + h / 2);
      }
      g.translate(cx + x, base + h / 2, cz + z);
      lots[Math.floor(rnd() * 3)]!.push(g);
    }
    const group = new THREE.Group();
    group.name = 'exterior';
    lots.forEach((list, i) => { if (list.length) group.add(new THREE.Mesh(mergeGeometries(list), materials[i])); });
    const street = new THREE.Mesh(new THREE.CircleGeometry(400, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#77766f', roughness: 0.95 }));
    street.position.set(cx, base, cz);
    group.add(street);
    return { group, materials, all: [...materials, street.material as THREE.MeshStandardMaterial] };
  }, [apartment]);

  useEffect(() => {
    sceneRefs.exterior = group;
    return () => { sceneRefs.exterior = null; group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); };
  }, [group]);
  useFrame(({ scene }) => {
    group.visible = sceneRefs.inside;
    const night = (scene.userData.sky as SkyState | undefined)?.night ?? 0;
    // The scene's environment map is a capture of the room; the street reflects the sky instead.
    for (const m of all) if (m.envMap !== sceneRefs.sky) { m.envMap = sceneRefs.sky; m.needsUpdate = true; }
    for (const m of materials) m.emissiveIntensity = night * 0.008;
  });
  return <primitive object={group} />;
}

/** The described view: named buildings, streets, water, parks and hills. */
function Landscape({ apartment, surroundings }: { apartment: Apartment; surroundings: Surroundings }) {
  const built = useMemo(() => {
    const xs = apartment.walls.flatMap((w) => [w.start[0], w.end[0]]), zs = apartment.walls.flatMap((w) => [w.start[1], w.end[1]]);
    const { layers, signs } = buildSurroundings(surroundings, {
      cx: (Math.min(...xs) + Math.max(...xs)) / 2, cz: (Math.min(...zs) + Math.max(...zs)) / 2,
      floorElevation: apartment.site.floorElevation, northOffset: apartment.site.northOffset,
    });
    const materials: Partial<Record<Layer, THREE.MeshStandardMaterial>> = {};
    for (const style of FACADE_STYLES) materials[style] = new THREE.MeshStandardMaterial({ ...facadeMaps(style), vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0, roughness: 1 });
    materials.matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 });
    const ripples = rippleMap();
    materials.water = new THREE.MeshStandardMaterial({ color: '#14455c', roughness: 0.12, envMapIntensity: 0.55, normalMap: ripples, normalScale: new THREE.Vector2(0.35, 0.35) });
    materials.lamps = new THREE.MeshStandardMaterial({ color: '#55534e', emissive: '#ffbd70', emissiveIntensity: 0, roughness: 0.8 });
    for (const tier of Object.keys(HAZE) as Array<keyof typeof HAZE>) {
      materials[tier] = new THREE.MeshStandardMaterial({ color: new THREE.Color().setScalar(1 - HAZE[tier]), vertexColors: true, roughness: 1, emissive: 0x000000 });
    }
    // Live mode has nothing to occlude the sky in street canyons, so dim its fill to match photo mode (which ignores this).
    for (const m of Object.values(materials)) if (m !== materials.water) m.envMapIntensity = 0.7;
    const group = new THREE.Group();
    group.name = 'exterior';
    for (const [key, geometry] of Object.entries(layers)) {
      if (geometry.getAttribute('position').count) group.add(Object.assign(new THREE.Mesh(geometry, materials[key as Layer]), { name: key }));
    }
    const signMaterials = signs.map((sign) => {
      const material = new THREE.MeshStandardMaterial({ ...signMaps(sign.text, sign.color, sign.wall), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 });
      group.add(new THREE.Mesh(sign.geometry, material));
      return material;
    });
    return { group, materials, signMaterials, all: [...Object.values(materials), ...signMaterials] };
  }, [apartment, surroundings]);
  const { group, materials, signMaterials, all } = built;
  const seen = useRef<SkyState>(undefined);

  useEffect(() => {
    sceneRefs.exterior = group;
    seen.current = undefined;
    return () => {
      sceneRefs.exterior = null;
      group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      for (const m of all) { for (const map of [m.map, m.roughnessMap, m.normalMap, m.emissiveMap]) map?.dispose(); m.dispose(); }
    };
  }, [group, all]);
  useFrame(({ scene }) => {
    group.visible = sceneRefs.inside;
    for (const m of all) if (m.envMap !== sceneRefs.sky) { m.envMap = sceneRefs.sky; m.needsUpdate = true; }
    const sky = scene.userData.sky as SkyState | undefined;
    if (!sky || sky === seen.current) return;
    seen.current = sky;
    const { night } = sky;
    for (const style of FACADE_STYLES) materials[style]!.emissiveIntensity = night * 0.008;
    materials.lamps!.emissiveIntensity = night * 0.06;
    for (const m of signMaterials) m.emissiveIntensity = night * 0.02;
    // Aerial perspective: distant surfaces pick up the light of the horizon sky.
    const horizon = [0, 0, 0], sum = [0, 0, 0];
    for (let i = 0; i < 8; i++) {
      sky.radiance(Math.cos(i * Math.PI / 4), 0.04, Math.sin(i * Math.PI / 4), horizon);
      for (let k = 0; k < 3; k++) sum[k]! += horizon[k]! / 8;
    }
    const peak = Math.max(...sum, 1e-9);
    for (const tier of Object.keys(HAZE) as Array<keyof typeof HAZE>) {
      materials[tier]!.emissive.setRGB((sum[0]! / peak) * 0.8, (sum[1]! / peak) * 0.93, (sum[2]! / peak) * 1.08);
      materials[tier]!.emissiveIntensity = peak * HAZE[tier];
    }
  });
  return <primitive object={group} />;
}

/** What the windows look out on. */
export function Exterior({ apartment }: { apartment: Apartment }) {
  const { surroundings } = apartment.site;
  return surroundings ? <Landscape apartment={apartment} surroundings={surroundings} /> : <CityBlock apartment={apartment} />;
}
