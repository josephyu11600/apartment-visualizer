import { useEffect, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getAsset, itemObject } from '../catalog';
import { applyTilt, orientedDims } from '../catalog/orientation';
import type { PlacedItem } from '../catalog/types';
import { buildCeilings, buildFloors, buildWalls, resolveWall, roomAt } from '../apartment/geometry';
import { buildFixture } from '../apartment/fixtures';
import type { Apartment } from '../apartment/schema';
import { getLibrary } from '../materials/library';
import { useStore } from '../store';
import { buildBounds, mergeStatic } from './mergeStatic';
import { setEmission } from './emitters';
import { inTurn } from './building';
import { invalidateLighting, sceneRefs } from './refs';

function disposeGeometry(root: THREE.Object3D) {
  root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
}

/**
 * Shadow maps store back faces, so a wall's or ceiling's own shadow starts exactly at its inner surface and depth bias
 * lets slivers of sun through. These casters run down the middle of the shell and are never drawn. (Making the visible
 * surfaces cast from both sides instead would cover thin parts such as doors in self-shadow speckle.)
 */
function shadowCore(apartment: Apartment) {
  const parts: THREE.BufferGeometry[] = [];
  const flat = (points: Array<[number, number]>, y: number) => {
    const g = new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z))));
    parts.push(g.rotateX(Math.PI / 2).translate(0, y, 0));
  };
  const heights = apartment.rooms.filter((r) => !r.outdoor).map((r) => r.ceilingHeight ?? apartment.defaults.ceilingHeight);
  const top = Math.max(...heights);
  for (const room of apartment.rooms) {
    if (room.outdoor) continue;
    const own = room.ceilingHeight ?? apartment.defaults.ceilingHeight;
    flat(room.polygon, own + 0.1);
    // The void above a dropped ceiling is indoors too.
    if (own < top - 0.01) flat(room.polygon, top + 0.1);
  }
  for (const wall of apartment.walls) {
    const { height, thickness, dir, length } = resolveWall(wall, apartment);
    const [dx, dz] = dir, t = thickness / 2;
    const [ax, az] = wall.start, [bx, bz] = wall.end;
    flat([[ax - dx * t - dz * t, az - dz * t + dx * t], [bx + dx * t - dz * t, bz + dz * t + dx * t], [bx + dx * t + dz * t, bz + dz * t - dx * t], [ax - dx * t + dz * t, az - dz * t - dx * t]], height + 0.1);
    if (thickness < 0.1) continue;
    const outline = new THREE.Shape([[-t, -0.1], [length + t, -0.1], [length + t, height + 0.1], [-t, height + 0.1]].map(([u, v]) => new THREE.Vector2(u, v)));
    for (const o of wall.openings) {
      if (o.type === 'door' && wall.exterior && !o.openAngle) continue;
      // Stay clear of the hole's edges so reveals keep their own shading.
      const e = 0.02, u0 = o.offset - e, u1 = o.offset + o.width + e, v0 = Math.max(-0.09, o.sill - (o.sill ? e : 0.2)), v1 = Math.min(height, o.sill + o.height + e);
      outline.holes.push(new THREE.Path([[u0, v0], [u0, v1], [u1, v1], [u1, v0]].map(([u, v]) => new THREE.Vector2(u, v))));
    }
    // Outside walls block the sun at their outer face, so corners cut open by the dollhouse view don't glare.
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, reach = t + 0.05;
    const leftOpen = !roomAt(apartment, mx + dz * reach, mz - dx * reach), rightOpen = !roomAt(apartment, mx - dz * reach, mz + dx * reach);
    const shift = leftOpen === rightOpen ? 0 : (leftOpen ? 1 : -1) * (t - 0.005);
    parts.push(new THREE.ShapeGeometry(outline).applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(dx, 0, dz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-dz, 0, dx)).setPosition(ax + dz * shift, 0, az - dx * shift)));
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide }));
  mesh.castShadow = true;
  mesh.userData.shadowOnly = true;
  mesh.raycast = () => {};
  return mesh;
}

export function Shell({ apartment }: { apartment: Apartment }) {
  const shell = useMemo(() => {
    const library = getLibrary();
    const group = new THREE.Group();
    group.name = 'shell';
    group.add(buildWalls(apartment, library), buildFloors(apartment, library), buildCeilings(apartment, library), shadowCore(apartment));
    for (const fixture of apartment.fixtures) group.add(buildFixture(fixture, library));
    mergeStatic(group);
    buildBounds(group);
    return group;
  }, [apartment]);
  useEffect(() => {
    sceneRefs.shell = shell;
    invalidateLighting();
    return () => { if (sceneRefs.shell === shell) sceneRefs.shell = null; disposeGeometry(shell); };
  }, [shell]);
  return <primitive object={shell} />;
}

function Item({ item }: { item: PlacedItem }) {
  const asset = useStore((s) => getAsset(item.assetId, s.imported));
  const lampsOn = useStore((s) => s.env.lampsOn);
  const [object, setObject] = useState<THREE.Group | null>(null);
  const root = useMemo(() => new THREE.Group(), []);
  // Tipping turns this inner group, so models keep whatever transform they were built with.
  const holder = useMemo(() => new THREE.Group(), []);
  const { dims, color, light, tilt } = item;
  const dimsKey = dims.join();
  const lightKey = light ? `${light.on && lampsOn},${light.lumens},${light.temperature}` : '';

  useEffect(() => {
    if (!asset) return;
    let live = true;
    void inTurn(() => (live ? itemObject(asset, item) : null)).then((group) => { if (live && group) setObject(group); })
      .catch((error) => console.error(`Could not build ${asset.name}`, error));
    return () => { live = false; };
  }, [asset, dimsKey, color]); // eslint-disable-line

  useEffect(() => {
    if (!object) return;
    holder.add(object);
    buildBounds(object);
    invalidateLighting();
    return () => {
      holder.remove(object);
      // Imported models share cached geometry between copies.
      if (asset?.source === 'parametric') disposeGeometry(object);
      invalidateLighting();
    };
  }, [object, holder, asset]);

  useEffect(() => {
    if (object) setEmission(object, light && { ...light, on: light.on && lampsOn });
  }, [object, lightKey]); // eslint-disable-line

  useEffect(() => {
    root.userData.itemId = item.id;
    sceneRefs.items.set(item.id, root);
    return () => { sceneRefs.items.delete(item.id); };
  }, [root, item.id]);

  useEffect(() => {
    root.add(holder);
    if (asset) applyTilt(holder, asset, item);
    root.updateMatrixWorld(true);
    invalidateLighting();
  }, [root, holder, asset, dimsKey, tilt]); // eslint-disable-line

  useEffect(() => {
    root.position.set(...item.position);
    root.rotation.y = item.rotation;
    root.updateMatrixWorld(true);
    invalidateLighting();
  }, [root, item.position, item.rotation]);

  return <primitive object={root} />;
}

/** The wall or ceiling an item hangs on, as shell userData to match. */
function hostOf(item: PlacedItem, mount: string | undefined, apartment: Apartment) {
  const [x, , z] = item.position;
  // Pendants still read well without their ceiling; flat fittings turn into floating dots.
  if (mount === 'ceiling') return orientedDims(item.dims, item.tilt)[1] < 0.3 ? { kind: 'ceiling', id: roomAt(apartment, x, z)?.id } : null;
  if (mount !== 'wall') return null;
  let best = 0.4, id: string | undefined;
  for (const wall of apartment.walls) {
    const [ax, az] = wall.start, dx = wall.end[0] - ax, dz = wall.end[1] - az;
    const t = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) { best = d; id = wall.id; }
  }
  return { kind: 'wall', id };
}

/** In the dollhouse view, mounted items disappear together with the wall or ceiling that carries them. */
function useMountedVisibility(items: PlacedItem[], apartment: Apartment | null) {
  const imported = useStore((s) => s.imported);
  const hosts = useMemo(() => items.flatMap((item) => {
    const host = apartment && hostOf(item, getAsset(item.assetId, imported)?.mount, apartment);
    return host ? [{ item, host }] : [];
  }), [items, imported, apartment]);
  useFrame(() => {
    const { cameraMode, selectedId } = useStore.getState();
    const hidden = new Set<string>();
    if (cameraMode === 'orbit') sceneRefs.shell?.traverse((o) => {
      if (!o.visible && o.userData.kind) hidden.add(`${o.userData.kind}:${o.userData.wallId ?? o.userData.roomId}`);
    });
    // Built-in ceiling fittings (vents, AC cassettes) go with their ceiling too.
    for (const fixture of apartment?.fixtures ?? []) {
      if (fixture.size[1] > 0.12 || fixture.elevation < 2) continue;
      const room = roomAt(apartment!, fixture.position[0], fixture.position[1]);
      const root = sceneRefs.shell?.children.find((o) => o.userData.fixtureId === fixture.id);
      if (root) root.visible = !(cameraMode === 'plan' || hidden.has(`ceiling:${room?.id}`));
    }
    for (const { item, host } of hosts) {
      const root = sceneRefs.items.get(item.id);
      if (root) root.visible = item.id === selectedId || !hidden.has(`${host.kind}:${host.id}`);
    }
  });
}

export function Items() {
  const items = useStore((s) => s.items);
  useMountedVisibility(items, useStore((s) => s.apartment));
  return <>{items.map((item) => <Item key={item.id} item={item} />)}</>;
}
