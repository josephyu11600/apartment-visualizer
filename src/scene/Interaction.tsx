/** Selecting, dragging, rotating, tipping and dropping furniture: DOM pointer events plus one raycaster. */
import { Line } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { createItem, getAsset, itemObject, orientedDims, tipped, type TiltAxis } from '../catalog';
import type { Asset, PlacedItem } from '../catalog/types';
import { useStore } from '../store';
import { COARSE } from '../ui/media';
import { axes, ceilingHeightAt, footprint, pointerClaim, resolvePlacement, retilt, toObstacle, wrapAngle, type Guide, type Obstacle, type Placement } from './placement';
import { TOUCH_SLOP } from './navigation';
import { sceneRefs } from './refs';

const BLUE = '#ffb84d';
const RED = '#c8502d';
const DRAG_PX = 4;
/** A finger this close to the middle of the selected piece, in pixels, means the piece, however small it looks. */
const TOUCH_REACH = 30;
const slop = (e: PointerEvent) => (e.pointerType === 'touch' ? TOUCH_SLOP : DRAG_PX);
const MIME = 'application/x-asset';
const NDC = new THREE.Vector2();

interface Hit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  itemId?: string;
  kind?: string;
}

interface Pointer { x: number; y: number; alt: boolean; shift: boolean }

interface Press {
  pointerId: number;
  x: number;
  y: number;
  dragging: boolean;
  id: string;
  rotate: boolean;
  /** Item as it was when pressed. */
  start: PlacedItem;
  grab: THREE.Vector3;
  /** Item origin minus grab point; for wall items `along` is measured on the wall. */
  offset: THREE.Vector3;
  along: number;
  angle: number;
  /** Tipping: which arc was grabbed, and the screen direction that increases the angle. */
  tip?: { axis: TiltAxis; dir: [number, number] };
}

interface Arcs { x: THREE.Mesh | null; z: THREE.Mesh | null; hover: TiltAxis | null }

const TIP_STEP = Math.PI / 12;
const TIP_MAGNET = (10 * Math.PI) / 180;
const TIP_PIXELS_PER_RADIAN = 70;

/** 15° steps with a stronger pull to the quarter turns. */
function snapTip(angle: number) {
  const quarter = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
  return Math.abs(angle - quarter) <= TIP_MAGNET ? quarter : Math.round(angle / TIP_STEP) * TIP_STEP;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
const changed = (item: PlacedItem, next: { position: number[]; rotation: number; tilt?: number[] }) =>
  !next.position.every((v, i) => near(v, item.position[i]!))
  || Math.abs(wrapAngle(next.rotation - item.rotation)) > 1e-4
  || ('tilt' in next && !([0, 1] as const).every((i) => near(next.tilt?.[i] ?? 0, item.tilt?.[i] ?? 0)));

/** Door and window parts carry their own kind inside the wall's group. */
const wallLike = (h: Hit) => h.kind === 'wall' || h.kind === 'opening' || h.kind === 'fixture';

const shown = (o: THREE.Object3D | null) => {
  for (; o; o = o.parent) if (!o.visible || o.userData.helper) return false;
  return true;
};

const obstacles = (skip?: string): Obstacle[] => {
  const { items, imported } = useStore.getState();
  return items.flatMap((item) => {
    const asset = item.id === skip ? undefined : getAsset(item.assetId, imported);
    return asset ? [toObstacle(item, asset)] : [];
  });
};

export default function Interaction() {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const invalidate = useThree((s) => s.invalidate);
  const coarse = useMemo(() => matchMedia(COARSE).matches, []);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);

  const items = useStore((s) => s.items);
  const imported = useStore((s) => s.imported);
  const apartment = useStore((s) => s.apartment);
  const selectedId = useStore((s) => s.selectedId);
  const draggingAssetId = useStore((s) => s.draggingAssetId);

  const [guides, setGuides] = useState<Guide[]>([]);
  const [preview, setPreview] = useState<{ asset: Asset; item: PlacedItem; valid: boolean } | null>(null);
  const [model, setModel] = useState<THREE.Group | null>(null);

  const press = useRef<Press | null>(null);
  const pending = useRef<Pointer | null>(null);
  /** Latest preview, readable from event handlers before React re-renders. */
  const ghost = useRef<typeof preview>(null);
  const ring = useRef<THREE.Mesh>(null);
  const arcs = useRef<Arcs>({ x: null, z: null, hover: null });
  /** Keeps the same array while the guides don't move, so their lines aren't rebuilt. */
  const showGuides = useMemo(() => (next: Guide[]) => setGuides((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next)), []);
  const controlsRef = useRef(controls);
  controlsRef.current = controls;

  const api = useMemo(() => {
    const setRay = (p: Pointer) => {
      const r = gl.domElement.getBoundingClientRect();
      NDC.set(((p.x - r.left) / r.width) * 2 - 1, -((p.y - r.top) / r.height) * 2 + 1);
      camera.updateMatrixWorld();
      raycaster.setFromCamera(NDC, camera);
    };

    /** First visible surface under the pointer, optionally ignoring one item or all items. */
    const cast = (skip?: string | ((h: Hit) => boolean)): Hit | null => {
      const roots: THREE.Object3D[] = [...sceneRefs.items.values()];
      if (sceneRefs.shell) roots.push(sceneRefs.shell);
      for (const r of roots) r.updateWorldMatrix(true, true);
      for (const i of raycaster.intersectObjects(roots, true)) {
        if (!(i.object as THREE.Mesh).isMesh || !shown(i.object)) continue;
        let itemId: string | undefined;
        let kind: string | undefined;
        for (let o: THREE.Object3D | null = i.object; o; o = o.parent) {
          itemId ??= o.userData.itemId as string | undefined;
          kind ??= o.userData.kind as string | undefined;
        }
        const normal = i.face ? i.face.normal.clone().transformDirection(i.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
        if (normal.dot(raycaster.ray.direction) > 0) normal.negate();
        const hit: Hit = { point: i.point.clone(), normal, itemId, kind };
        if (typeof skip === 'string' ? itemId === skip : skip?.(hit)) continue;
        return hit;
      }
      return null;
    };

    const onPlane = (y: number): THREE.Vector3 | null => {
      const out = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
      return out && out.distanceTo(raycaster.ray.origin) < 200 ? out : null;
    };

    /** Where a finger takes hold of the selected piece, if it is on it or near its middle. */
    const holds = (p: Pointer, item: PlacedItem, hit: Hit | null): THREE.Vector3 | null => {
      if (hit?.itemId === item.id) return hit.point;
      const root = sceneRefs.items.get(item.id);
      if (!root) return null;
      const middle = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3());
      const at = middle.clone().project(camera);
      if (at.z > 1) return null;
      const r = gl.domElement.getBoundingClientRect();
      const away = Math.hypot(r.left + ((at.x + 1) / 2) * r.width - p.x, r.top + ((1 - at.y) / 2) * r.height - p.y);
      return away <= TOUCH_REACH ? middle : null;
    };

    const hitsRing = () => !!ring.current && raycaster.intersectObject(ring.current, false).length > 0;

    const hitsArc = (): { axis: TiltAxis; point: THREE.Vector3; mesh: THREE.Mesh } | null => {
      let best: { axis: TiltAxis; point: THREE.Vector3; mesh: THREE.Mesh; distance: number } | null = null;
      for (const axis of ['x', 'z'] as const) {
        const mesh = arcs.current[axis];
        if (!mesh) continue;
        mesh.updateWorldMatrix(true, false);
        const hit = raycaster.intersectObject(mesh, false)[0];
        if (hit && (!best || hit.distance < best.distance)) best = { axis, point: hit.point, mesh, distance: hit.distance };
      }
      return best;
    };

    /** The way across the screen that a grabbed point moves as the tip angle grows. */
    const tipDirection = (point: THREE.Vector3, mesh: THREE.Mesh, rotation: number, axis: TiltAxis): [number, number] => {
      const spin = axes(rotation)[axis];
      const tangent = new THREE.Vector3(spin[0], 0, spin[1]).cross(point.clone().sub(mesh.getWorldPosition(new THREE.Vector3())));
      const { width, height } = gl.domElement.getBoundingClientRect();
      const a = point.clone().project(camera);
      const b = point.clone().add(tangent.setLength(0.1)).project(camera);
      const x = ((b.x - a.x) * width) / 2;
      const y = ((a.y - b.y) * height) / 2;
      const length = Math.hypot(x, y);
      return length > 0.5 ? [x / length, y / length] : [0, 1];
    };

    /** Where a not-yet-placed asset would go. */
    const previewAt = (p: Pointer): Placement | null => {
      const { apartment, draggingAssetId, imported, snap } = useStore.getState();
      const asset = draggingAssetId ? getAsset(draggingAssetId, imported) : undefined;
      if (!apartment || !asset) return null;
      setRay(p);
      let item = ghost.current?.asset.id === asset.id ? ghost.current.item : createItem(asset, [0, 0, 0], 0);
      const hit = cast();
      let desired: { x: number; y?: number; z: number };
      let normal: THREE.Vector3 | undefined;
      if (asset.mount === 'wall') {
        const wall = cast((h) => !wallLike(h)) ?? hit;
        const q = wall?.point ?? onPlane(asset.mountHeight ?? 1.5);
        if (!q) return null;
        const side = wall && Math.abs(wall.normal.y) < 0.5;
        desired = { x: q.x, y: side ? q.y : undefined, z: q.z };
        normal = side ? wall.normal : undefined;
      } else {
        const q = hit?.point ?? onPlane(0);
        if (!q) return null;
        desired = { x: q.x, y: q.y, z: q.z };
        normal = hit?.normal;
      }
      const res = resolvePlacement({
        apartment, asset, dims: item.dims, desired, rotation: item.rotation, others: obstacles(),
        snap: snap && !p.alt, hitNormal: normal?.toArray(),
      });
      item = { ...item, position: res.position, rotation: res.rotation };
      ghost.current = { asset, item, valid: res.valid };
      setPreview(ghost.current);
      showGuides(res.guides);
      return res;
    };

    sceneRefs.tryPlace = (x, y) => {
      if (!previewAt({ x, y, alt: false, shift: false })?.valid) return false;
      // It must also be in plain view, not tucked behind a wall: look at its middle and the corners of its upper half.
      const { item, asset } = ghost.current!;
      const [w, h, d] = item.dims;
      const eye = camera.getWorldPosition(new THREE.Vector3());
      const low = asset.mount === 'wall' ? -h / 2 : 0;
      const points = [[0, 0.5, 0], [-0.45, 0.9, -0.45], [0.45, 0.9, -0.45], [-0.45, 0.9, 0.45], [0.45, 0.9, 0.45]] as const;
      const seen = points.filter(([px, py, pz]) => {
        const to = new THREE.Vector3(px * w, low + py * h, pz * d).applyAxisAngle(THREE.Object3D.DEFAULT_UP, item.rotation).add(new THREE.Vector3(...item.position)).sub(eye);
        const distance = to.length();
        raycaster.set(eye, to.normalize());
        const hit = cast();
        return !hit || hit.point.distanceTo(eye) > distance - 0.03;
      });
      return seen.length === points.length;
    };

    const clearPreview = () => {
      ghost.current = null;
      setPreview(null);
      showGuides([]);
    };

    const place = () => {
      const g = ghost.current;
      if (!g) return;
      useStore.getState().addItem(g.item);
      useStore.getState().set({ draggingAssetId: null });
      clearPreview();
    };

    const dragTo = (p: Pointer) => {
      const current = press.current;
      const { apartment, items, imported, snap, updateItem } = useStore.getState();
      const item = items.find((i) => i.id === current?.id);
      const asset = item && getAsset(item.assetId, imported);
      if (!current || !apartment || !item || !asset) return;
      if (current.tip) {
        const { axis, dir } = current.tip;
        let delta = ((p.x - current.x) * dir[0] + (p.y - current.y) * dir[1]) / TIP_PIXELS_PER_RADIAN;
        const from = current.start.tilt?.[axis === 'x' ? 0 : 1] ?? 0;
        if (!p.shift) delta = snapTip(from + delta) - from;
        // Always from where the drag began, so backing out of a wall never accumulates.
        const next = tipped(current.start.rotation, current.start.tilt, axis, delta, asset.mount === 'wall');
        const { valid: _, ...patch } = retilt(apartment, asset, current.start, next, obstacles(item.id));
        if (changed(item, patch)) updateItem(item.id, patch, { commit: false });
        return;
      }
      setRay(p);
      let desired: { x: number; y?: number; z: number };
      let normal: [number, number, number] | undefined;
      let rotation = item.rotation;
      let snapping = snap && !p.alt;
      const [sx, sy, sz] = current.start.position;
      if (current.rotate) {
        const q = onPlane(current.grab.y);
        if (!q) return;
        rotation = current.start.rotation + Math.atan2(q.x - sx, q.z - sz) - current.angle;
        if (!p.shift) rotation = Math.round(rotation / (Math.PI / 12)) * (Math.PI / 12);
        rotation = wrapAngle(rotation);
        desired = { x: sx, y: sy, z: sz };
        normal = [0, 1, 0];
        snapping = false;
      } else if (asset.mount === 'wall') {
        const hit = cast((h) => h.itemId === item.id || !wallLike(h));
        const side = hit && Math.abs(hit.normal.y) < 0.5;
        const q = hit?.point ?? onPlane(current.grab.y);
        if (!q) return;
        if (side) {
          const n = hit.normal;
          const len = Math.hypot(n.x, n.z) || 1;
          desired = { x: q.x + (n.z / len) * current.along, y: q.y + current.offset.y, z: q.z - (n.x / len) * current.along };
          normal = n.toArray();
        } else {
          desired = { x: q.x + current.offset.x, y: item.position[1], z: q.z + current.offset.z };
        }
      } else {
        const hit = asset.mount === 'surface' ? cast(item.id) : null;
        const top = hit && hit.normal.y > 0.7 ? hit : null;
        const q = onPlane(current.grab.y) ?? top?.point;
        if (!q) return;
        desired = { x: q.x + current.offset.x, y: top?.point.y, z: q.z + current.offset.z };
        normal = top?.normal.toArray();
      }
      const res = resolvePlacement({
        apartment, asset, dims: orientedDims(item.dims, item.tilt), desired, rotation, others: obstacles(item.id), snap: snapping, hitNormal: normal,
      });
      if (changed(item, res)) updateItem(item.id, { position: res.position, rotation: res.rotation }, { commit: false });
      showGuides(res.guides);
    };

    const endPress = () => {
      const current = press.current;
      if (!current) return;
      if (pending.current && current.dragging) dragTo(pending.current);
      pending.current = null;
      press.current = null;
      pointerClaim.active = false;
      if (current.dragging) useStore.getState().set({ interacting: false });
      if (controlsRef.current) controlsRef.current.enabled = useStore.getState().cameraMode !== 'walk';
      showGuides([]);
    };

    return { setRay, cast, onPlane, holds, hitsRing, hitsArc, tipDirection, previewAt, clearPreview, place, dragTo, endPress };
  }, [gl, camera, raycaster, showGuides]);

  useEffect(() => {
    const el = gl.domElement;
    const pointer = (e: MouseEvent): Pointer => ({ x: e.clientX, y: e.clientY, alt: e.altKey, shift: e.shiftKey });
    let down: { x: number; y: number } | null = null;

    // Capture phase, so furniture claims the press before the camera controls see it.
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !e.isPrimary) {
        // Two fingers move the view, so let go of the furniture; neither finger is a tap any more.
        down = null;
        if (press.current) {
          api.endPress();
          el.style.cursor = '';
        }
        return;
      }
      if (e.button !== 0 || !e.isPrimary) return;
      down = { x: e.clientX, y: e.clientY };
      const s = useStore.getState();
      if (s.draggingAssetId || s.furnitureLocked) return;
      api.setRay(pointer(e));
      const touch = e.pointerType === 'touch';
      const selected = s.items.find((i) => i.id === s.selectedId);
      const under = touch ? api.cast() : null;
      // A finger covers a small piece and its handles at once: moving the piece comes first.
      const held = touch && selected ? api.holds(pointer(e), selected, under) : null;
      const arc = held ? null : api.hitsArc();
      const rotate = !held && !arc && api.hitsRing();
      const hit = held || rotate || arc ? null : touch ? under : api.cast();
      const id = held || rotate || arc ? s.selectedId : hit?.itemId;
      const item = s.items.find((i) => i.id === id);
      if (!item) return;
      // One finger moves the view, also across furniture. A tap selects a piece, and then it can be dragged.
      if (touch && item !== selected) return;
      s.select(item.id);
      if (item.locked) return;
      const [x, y, z] = item.position;
      const grab = arc ? arc.point : rotate ? new THREE.Vector3(x, ring.current!.position.y, z) : held ?? hit!.point;
      const offset = new THREE.Vector3(x - grab.x, y - grab.y, z - grab.z);
      const r = axes(item.rotation).x;
      const at = api.onPlane(grab.y);
      press.current = {
        pointerId: e.pointerId, x: e.clientX, y: e.clientY, dragging: false, id: item.id, rotate, start: item, grab, offset,
        // Wall tangent used while dragging is the item's local +x.
        along: offset.x * r[0] + offset.z * r[1],
        angle: at ? Math.atan2(at.x - x, at.z - z) : 0,
        tip: arc ? { axis: arc.axis, dir: api.tipDirection(arc.point, arc.mesh, item.rotation, arc.axis) } : undefined,
      };
      arcs.current.hover = arc?.axis ?? null;
      pointerClaim.active = true;
      if (controlsRef.current) controlsRef.current.enabled = false;
      el.setPointerCapture(e.pointerId);
    };

    const onMove = (e: PointerEvent) => {
      const s = useStore.getState();
      const current = press.current;
      if (current) {
        if (!current.dragging) {
          if (Math.hypot(e.clientX - current.x, e.clientY - current.y) <= slop(e)) return;
          current.dragging = true;
          s.beginEdit();
          s.set({ interacting: true });
          el.style.cursor = 'grabbing';
        }
        pending.current = pointer(e);
      } else if (s.draggingAssetId || e.buttons === 0) {
        pending.current = pointer(e);
      }
      invalidate();
    };

    const onUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const click = down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= slop(e);
      down = null;
      const s = useStore.getState();
      if (press.current) {
        const { dragging, rotate, tip } = press.current;
        api.endPress();
        el.style.cursor = '';
        // The press went to the selected piece; a tap may still mean another one right beside it.
        if (e.pointerType === 'touch' && e.type === 'pointerup' && !dragging && !rotate && !tip) {
          api.setRay(pointer(e));
          const id = api.cast()?.itemId;
          if (id) s.select(id);
        }
      } else if (click && s.draggingAssetId) {
        api.previewAt(pointer(e));
        api.place();
      } else if (click && !s.furnitureLocked) {
        api.setRay(pointer(e));
        const hit = api.cast();
        // Mouse presses already selected their item; a tap selects here, and a click on anything else clears the selection.
        s.select(hit?.itemId ?? null);
      }
    };

    const onCancel = () => api.endPress();
    const onLeave = () => {
      if (useStore.getState().draggingAssetId && !press.current) api.clearPreview();
      if (!press.current) {
        pending.current = null;
        el.style.cursor = '';
        arcs.current.hover = null;
        invalidate();
      }
    };

    const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes(MIME);
    const onDragOver = (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      pending.current = pointer(e);
      invalidate();
    };
    const onDragLeave = () => {
      pending.current = null;
      api.clearPreview();
    };
    const onDrop = (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      pending.current = null;
      const id = e.dataTransfer!.getData(MIME);
      if (id && id !== useStore.getState().draggingAssetId) useStore.getState().set({ draggingAssetId: id });
      api.previewAt(pointer(e));
      api.place();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useStore.getState().draggingAssetId) {
        useStore.getState().set({ draggingAssetId: null });
        api.clearPreview();
      }
    };

    el.addEventListener('pointerdown', onDown, { capture: true });
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('dragover', onDragOver);
    el.addEventListener('dragleave', onDragLeave);
    el.addEventListener('drop', onDrop);
    window.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('pointerdown', onDown, { capture: true });
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('dragover', onDragOver);
      el.removeEventListener('dragleave', onDragLeave);
      el.removeEventListener('drop', onDrop);
      window.removeEventListener('keydown', onKey);
      api.endPress();
      el.style.cursor = '';
    };
  }, [gl, invalidate, api]);

  useEffect(() => {
    if (!draggingAssetId) api.clearPreview();
  }, [draggingAssetId, api]);

  // At most one scene update per frame, however fast the pointer reports.
  useFrame(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    if (press.current) {
      if (press.current.dragging) api.dragTo(p);
    } else if (useStore.getState().draggingAssetId) {
      api.previewAt(p);
    } else {
      api.setRay(p);
      const arc = api.hitsArc()?.axis ?? null;
      if (arc !== arcs.current.hover) {
        arcs.current.hover = arc;
        invalidate();
      }
      gl.domElement.style.cursor = useStore.getState().furnitureLocked ? '' : arc ? 'grab' : api.hitsRing() ? 'pointer' : api.cast()?.itemId ? 'grab' : '';
    }
  });

  // Preview model: rebuilt only when the asset changes.
  const previewAsset = preview?.asset;
  useEffect(() => {
    if (!previewAsset || !ghost.current) return;
    let cancelled = false;
    void Promise.resolve(itemObject(previewAsset, ghost.current.item)).then((group) => {
      if (cancelled) return;
      group.traverse((o) => {
        if ((o as THREE.Light).isLight) o.visible = false;
      });
      setModel(group);
      invalidate();
    });
    return () => {
      cancelled = true;
      setModel(null);
    };
  }, [previewAsset, invalidate]);

  const selected = items.find((i) => i.id === selectedId);
  const selectedAsset = selected && getAsset(selected.assetId, imported);
  const selectedValid = useMemo(() => {
    if (!apartment || !selected || !selectedAsset) return true;
    const [x, y, z] = selected.position;
    return resolvePlacement({
      apartment, asset: selectedAsset, dims: orientedDims(selected.dims, selected.tilt), desired: { x, y, z }, rotation: selected.rotation,
      others: obstacles(selected.id), snap: false, hitNormal: selectedAsset.mount === 'wall' ? undefined : [0, 1, 0],
    }).valid;
    // `items` covers every other obstacle.
  }, [apartment, selected, selectedAsset, items]);

  let ringY = 0;
  if (selected && selectedAsset?.mount === 'surface') ringY = selected.position[1];
  const size = selected ? orientedDims(selected.dims, selected.tilt) : null;
  const radius = size ? Math.hypot(size[0], size[2]) / 2 + 0.12 : 0;
  const showRing = selected && selectedAsset && selectedAsset.mount !== 'wall' && !selected.locked && !draggingAssetId;
  // Under a finger these would cover a small piece, and tip it over when it was meant to move. The Edit sheet tips it instead.
  const showArcs = !coarse && selected && selectedAsset && !selected.locked && !draggingAssetId;
  const guideY = selected ? (selectedAsset?.mount === 'surface' ? selected.position[1] : 0) + 0.012 : 0.012;

  return (
    <group userData={{ helper: true }}>
      {preview && model && (
        <group position={preview.item.position} rotation-y={preview.item.rotation}>
          <primitive object={model} />
        </group>
      )}
      {preview && <Outline item={preview.item} mount={preview.asset.mount} valid={preview.valid} />}
      {selected && selectedAsset && <Outline item={selected} mount={selectedAsset.mount} valid={selectedValid} />}
      {showRing && (
        <group position={[selected.position[0], 0, selected.position[2]]}>
          <mesh position-y={ringY + 0.015} rotation-x={-Math.PI / 2}>
            <ringGeometry args={[radius - 0.008, radius + 0.008, 96]} />
            <meshBasicMaterial color={selectedValid ? BLUE : RED} toneMapped={false} transparent opacity={0.85} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[Math.sin(selected.rotation) * radius, ringY + 0.018, Math.cos(selected.rotation) * radius]} rotation-x={-Math.PI / 2}>
            <circleGeometry args={[0.055, 32]} />
            <meshBasicMaterial color={selectedValid ? BLUE : RED} toneMapped={false} />
          </mesh>
        </group>
      )}
      {/* Wider invisible target for the ring; the raycaster still hits it. */}
      {showRing && (
        <mesh ref={ring} position={[selected.position[0], ringY + 0.015, selected.position[2]]} rotation-x={-Math.PI / 2} visible={false}>
          <ringGeometry args={[radius - 0.07, radius + 0.09, 64]} />
          <meshBasicMaterial side={THREE.DoubleSide} />
        </mesh>
      )}
      {showArcs && <TiltArcs key={selected.id} item={selected} mount={selectedAsset.mount} arcs={arcs} />}
      {guides.map((g, i) => (
        <Line key={i} points={[[g.from[0], guideY, g.from[1]], [g.to[0], guideY, g.to[1]]]} color={BLUE} lineWidth={1} dashed dashSize={0.08} gapSize={0.05} toneMapped={false} />
      ))}
    </group>
  );
}

function Outline({ item, mount, valid }: { item: PlacedItem; mount: Asset['mount']; valid: boolean }) {
  const [x, y, z] = item.position;
  const [w, h, d] = orientedDims(item.dims, item.tilt);
  const lo = mount === 'ceiling' ? y - h : mount === 'wall' ? y - h / 2 : y;
  // Built around the origin and moved as a group: dragging never rebuilds the line geometry.
  const { base, faint, top, edges } = useMemo(() => {
    const corners = footprint([0, 0], 0, w, d, mount);
    const ringAt = (at: number) => [...corners, corners[0]!].map(([cx, cz]) => [cx, at, cz] as [number, number, number]);
    return {
      base: ringAt(0.006),
      faint: ringAt(0.006),
      top: ringAt(h),
      edges: corners.flatMap(([cx, cz]) => [[cx, 0, cz], [cx, h, cz]] as [number, number, number][]),
    };
  }, [w, h, d, mount]);
  const color = valid ? BLUE : RED;
  return (
    <>
      <group position={[x, lo, z]} rotation-y={item.rotation}>
        {/* Ground outline reads through furniture; the box above it is depth tested. */}
        <Line points={base} color={color} lineWidth={2} toneMapped={false} />
        <Line points={faint} color={color} lineWidth={1} transparent opacity={0.35} depthTest={false} toneMapped={false} />
        <Line points={top} color={color} lineWidth={1} transparent opacity={0.7} toneMapped={false} />
        <Line points={edges} segments color={color} lineWidth={1} transparent opacity={0.7} toneMapped={false} />
      </group>
      {mount === 'ceiling' && <CeilingDrop x={x} z={z} color={color} />}
    </>
  );
}

const ARC = (100 * Math.PI) / 180;
const ARC_PIXELS = 46;
const ARC_COLORS = { x: BLUE, z: '#ffe0b0' };
const AT = new THREE.Vector3();
const EYE = new THREE.Vector3();

/** Two small arcs beside the selected item: tip it forward/back, or sideways. A constant size on screen. */
function TiltArcs({ item, mount, arcs }: { item: PlacedItem; mount: Asset['mount']; arcs: RefObject<Arcs> }) {
  const root = useRef<THREE.Group>(null);
  const groups = useRef<{ x: THREE.Group | null; z: THREE.Group | null }>({ x: null, z: null });
  const [w, h, d] = orientedDims(item.dims, item.tilt);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [invalidate]);

  useFrame(({ camera, size }) => {
    const group = root.current;
    if (!group) return;
    group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    group.getWorldPosition(AT);
    const ortho = camera as THREE.OrthographicCamera;
    const unit = ortho.isOrthographicCamera
      ? (ortho.top - ortho.bottom) / ortho.zoom / size.height
      : (2 * camera.getWorldPosition(EYE).distanceTo(AT) * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2)) / size.height;
    const r = ARC_PIXELS * unit;
    const gap = 12 * unit;
    const zc = mount === 'wall' ? d / 2 : 0;
    const top = mount === 'ceiling' ? -h : mount === 'wall' ? h / 2 : h;
    const y = mount === 'ceiling' ? top + 0.75 * r : top - 0.75 * r;
    // Each sits on whichever side faces the camera, and stays put while being dragged.
    const local = group.worldToLocal(camera.getWorldPosition(EYE));
    const dragging = useStore.getState().interacting;
    for (const axis of ['x', 'z'] as const) {
      const arc = groups.current[axis];
      if (!arc) continue;
      if (!dragging || arc.userData.side === undefined) arc.userData.side = axis === 'z' && mount === 'wall' ? 1 : (axis === 'x' ? local.x : local.z - zc) < 0 ? -1 : 1;
      const side = arc.userData.side as number;
      if (axis === 'x') arc.position.set(side * (w / 2 + gap), y, zc);
      else arc.position.set(0, y, zc + side * (d / 2 + gap));
      arc.scale.setScalar(r);
      const hot = arcs.current.hover === axis;
      arc.traverse((o) => {
        const material = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (material && o.visible) material.opacity = hot ? 1 : 0.55;
      });
    }
  });

  return (
    <group ref={root} position={item.position} rotation-y={item.rotation}>
      {(['x', 'z'] as const).map((axis) => (
        <group key={axis} ref={(g) => { groups.current[axis] = g; }} rotation-y={axis === 'x' ? Math.PI / 2 : 0}>
          <group rotation-z={mount === 'ceiling' ? Math.PI : 0}>
            <mesh rotation-z={(Math.PI - ARC) / 2} renderOrder={20}>
              <torusGeometry args={[1, 0.032, 8, 48, ARC]} />
              <meshBasicMaterial color={ARC_COLORS[axis]} toneMapped={false} transparent depthTest={false} depthWrite={false} />
            </mesh>
            {[-1, 1].map((end) => (
              <mesh key={end} position={[Math.sin((end * ARC) / 2), Math.cos((end * ARC) / 2), 0]} rotation-z={-end * (Math.PI / 2 + ARC / 2)} renderOrder={20}>
                <coneGeometry args={[0.11, 0.24, 16]} />
                <meshBasicMaterial color={ARC_COLORS[axis]} toneMapped={false} transparent depthTest={false} depthWrite={false} />
              </mesh>
            ))}
            {/* Wider invisible target, about 30 px across. */}
            <mesh ref={(m) => { arcs.current[axis] = m; }} rotation-z={(Math.PI - ARC) / 2} visible={false}>
              <torusGeometry args={[1, 0.32, 8, 24, ARC]} />
              <meshBasicMaterial />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
}

/** Ceiling items hang out of sight in the dollhouse view; drop a plumb line to the floor. */
const DROP: [number, number, number][] = [[0, 0, 0], [0, 1, 0]];
function CeilingDrop({ x, z, color }: { x: number; z: number; color: string }) {
  const apartment = useStore((s) => s.apartment);
  if (!apartment) return null;
  return (
    <group position={[x, 0.01, z]} scale-y={ceilingHeightAt(apartment, x, z) - 0.01}>
      <Line points={DROP} color={color} lineWidth={1} dashed dashSize={0.1} gapSize={0.08} transparent opacity={0.6} toneMapped={false} />
    </group>
  );
}
