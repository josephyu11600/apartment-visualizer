/**
 * The navigation itself: DOM input applied to the camera the moment it arrives, inertia and flights advanced
 * once per frame, and the dollhouse opening. Nothing here goes through React.
 */
import * as THREE from 'three';
import { apartmentBounds, roomAt } from '../apartment/geometry';
import type { Apartment, Vec2 } from '../apartment/schema';
import { useStore, type CameraMode } from '../store';
import {
  classifyFingers, classifyWheel, forwardOf, halfTan, navigation, outward, panBy, turnBy,
  SETTLE_MS, TOUCH_SLOP, turnBetween, wallHidden, type TwoFingerKind, type View, type WallPlan, type WheelKind, type WheelMemory,
} from './navigation';
import {
  barriers, buildGrid, doorAssist, doorWanted, findPath, nearestFree, obstacleBoxes, openYaw, passages, reachable, walkBy, type Grid, type Passage, type World,
} from './navigationWalk';
import {
  adopt, clampFocus, createOrbit, FOCUS_HEIGHT, magnify, MIN_DISTANCE, orbitCamera, slide, turn, type Bounds,
} from './navigationOrbit';
import { getAsset } from '../catalog';
import { pointerClaim } from './placement';
import { sceneRefs, wake } from './refs';

const EYE = 1.55;
const WALK_SPEED = 1.4;
const RUN = 1.85;
const WALK_PITCH = -0.08;
const PLAN_FOV = 12;
const ORBIT_FOV = 45;
const FLY_SECONDS = 0.7;
const DRAG_PX = 4;
/** Coasting after a flick dies away within COAST seconds. */
const TAU = 0.05;
const COAST = 0.15;

/** A view described by what it looks at, so very different lenses blend without lurching. */
interface Pose {
  target: THREE.Vector3;
  yaw: number;
  pitch: number;
  /** Visible height at the target, metres. */
  height: number;
  fov: number;
  /** What orbiting turns about, when that is not the target. */
  focus?: THREE.Vector3;
}

type Gesture = 'orbit' | 'pan' | 'look';

const UI = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"], [role="slider"], [role="radiogroup"]';
const inUi = (t: EventTarget | null) => t instanceof Element && t.closest(UI) !== null;
const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract']);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const shown = (o: THREE.Object3D | null) => {
  for (; o; o = o.parent) if (!o.visible || o.userData.helper) return false;
  return true;
};

function poseAt(position: THREE.Vector3, target: THREE.Vector3, fov: number): Pose {
  const d = new THREE.Vector3().subVectors(target, position);
  const length = d.length() || 1;
  return { target: target.clone(), yaw: Math.atan2(-d.x, -d.z), pitch: Math.asin(d.y / length), height: 2 * length * halfTan(fov), fov };
}

export function createNavigation(camera: THREE.PerspectiveCamera, el: HTMLCanvasElement) {
  const view: View = { position: camera.position, yaw: 0, pitch: 0 };
  /** The surface last grabbed, for depth in walk and plan. Orbit has its own focus, in `rig`. */
  const pivot = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const keys = new Set<string>();
  let fly: { from: Pose; to: Pose; t: number; done: () => void; focus?: THREE.Vector3 } | null = null;
  let saved: Pose | null = null;
  const savedFocus = new THREE.Vector3();
  let world: World = { walls: [], boxes: [] };
  let ways: Passage[] = [];
  let grid: Grid | null = null;
  /** What `world.boxes` and `grid` were built from. */
  let furnished: unknown = null;
  /** A click-to-glide in progress. */
  let route: { points: Vec2[]; lengths: number[]; t: number; seconds: number; face: number | null } | null = null;
  const nudge = { x: 0, z: 0 };
  /** Where walking was entered, to tell whether the orbit view should follow. */
  const entered = new THREE.Vector3(NaN, 0, 0);
  /** Where the walker stood, and the orbit view shown in exchange. Untouched, walking resumes there. */
  const left = { at: new THREE.Vector3(NaN, 0, 0), yaw: 0, seen: new THREE.Vector3() };
  const rig = createOrbit();
  const bounds: Bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0, ceiling: 2.7, maxDistance: 60 };
  const screen = { width: 1, height: 1, fov: ORBIT_FOV };
  /** Where the orbit rig last put the camera; if it is elsewhere, something else has moved it. */
  const placed = new THREE.Vector3(NaN, 0, 0);
  const center = new THREE.Vector3();
  let radius = 10;

  // Scratch: nothing below allocates per event or per frame.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hits: THREE.Intersection[] = [];
  const forward = new THREE.Vector3();
  const under = new THREE.Vector3();
  const hitPoint = new THREE.Vector3();
  const hitNormal = new THREE.Vector3();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let rect = el.getBoundingClientRect();

  const mode = (): CameraMode => useStore.getState().cameraMode;
  const live = () => useStore.getState().renderMode === 'live';

  const touchInput = () => {
    navigation.lastInput = performance.now();
    navigation.moving = true;
    wake.now();
  };

  const sync = () => {
    camera.rotation.set(view.pitch, view.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
  };

  const inside = () => {
    const a = useStore.getState().apartment;
    if (!a) return false;
    const room = roomAt(a, camera.position.x, camera.position.z);
    return !!room && !room.outdoor && camera.position.y < (room.ceilingHeight ?? a.defaults.ceilingHeight);
  };

  // ---------------------------------------------------------------- picking

  const setRay = (x: number, y: number) => {
    ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  };

  /** Nearest visible surface under the pointer into hitPoint/hitNormal; returns its userData. */
  const cast = (x: number, y: number): { kind?: string; itemId?: string } | null => {
    camera.updateMatrixWorld();
    setRay(x, y);
    hits.length = 0;
    if (sceneRefs.shell) ray.intersectObject(sceneRefs.shell, true, hits);
    for (const root of sceneRefs.items.values()) ray.intersectObject(root, true, hits);
    hits.sort((p, q) => p.distance - q.distance);
    for (const i of hits) {
      if (!(i.object as THREE.Mesh).isMesh || i.object.userData.shadowOnly || !shown(i.object)) continue;
      let kind: string | undefined;
      let itemId: string | undefined;
      for (let o: THREE.Object3D | null = i.object; o; o = o.parent) {
        kind ??= o.userData.kind as string | undefined;
        itemId ??= o.userData.itemId as string | undefined;
      }
      hitPoint.copy(i.point);
      if (i.face) hitNormal.copy(i.face.normal).transformDirection(i.object.matrixWorld);
      else hitNormal.set(0, 1, 0);
      if (hitNormal.dot(ray.ray.direction) > 0) hitNormal.negate();
      return { kind, itemId };
    }
    return null;
  };

  /** Surface under the pointer, else the floor, else a point as deep as the last pivot. */
  const anchor = (x: number, y: number, out: THREE.Vector3) => {
    if (cast(x, y)) return out.copy(hitPoint);
    if (ray.ray.intersectPlane(floorPlane, hitPoint) && Math.hypot(hitPoint.x - center.x, hitPoint.z - center.z) < radius * 1.5) return out.copy(hitPoint);
    return out;
  };

  /** As `anchor`, but on a miss the point is placed under the pointer at the pivot's depth (for pan and zoom). */
  const grabAt = (x: number, y: number) => {
    const depth = depthOf(pivot);
    under.set(Infinity, 0, 0);
    anchor(x, y, under);
    if (under.x !== Infinity) pivot.copy(under);
    else pivot.copy(ray.ray.direction).multiplyScalar(depth / Math.max(0.2, ray.ray.direction.dot(forwardOf(view.yaw, view.pitch, forward)))).add(camera.position);
  };

  const depthOf = (p: THREE.Vector3) => {
    forwardOf(view.yaw, view.pitch, forward);
    const d = (p.x - camera.position.x) * forward.x + (p.y - camera.position.y) * forward.y + (p.z - camera.position.z) * forward.z;
    return d > 0.3 ? d : 3;
  };

  // ---------------------------------------------------------------- moves

  const limit = () => {
    const p = camera.position;
    const far = radius + 40;
    p.x = THREE.MathUtils.clamp(p.x, center.x - far, center.x + far);
    p.z = THREE.MathUtils.clamp(p.z, center.z - far, center.z + far);
  };

  /** Brings the rig up to date before an orbit move. */
  const hold = () => {
    screen.width = rect.width;
    screen.height = rect.height;
    screen.fov = camera.fov;
    if (placed.distanceToSquared(camera.position) > 1e-10) adopt(rig, camera.position, view.yaw, view.pitch);
  };
  const show = () => {
    view.pitch = orbitCamera(rig, bounds, camera.position);
    view.yaw = rig.yaw;
    placed.copy(camera.position);
    sync();
  };
  const orbit = (dx: number, dy: number) => {
    hold();
    turn(rig, bounds, dx, dy);
    show();
  };
  /** Moves the focus without touching the view. */
  const refocus = (x: number, y: number, z: number) => {
    clampFocus(bounds, rig.focus.set(x, y, z));
    adopt(rig, camera.position, view.yaw, view.pitch);
    placed.copy(camera.position);
  };
  /** Pan in orbit: the ground under (x, y) follows the pointer by dx, dy. */
  const slideBy = (x: number, y: number, dx: number, dy: number) => {
    hold();
    slide(rig, bounds, screen, x - rect.left, y - rect.top, dx, dy);
    show();
  };

  const pan = (dx: number, dy: number, depth: number) => {
    const y = camera.position.y;
    const x = camera.position.x;
    const z = camera.position.z;
    panBy(view, dx, dy, depth, camera.fov, rect.height);
    if (mode() === 'walk') {
      const nx = camera.position.x - x;
      const nz = camera.position.z - z;
      camera.position.set(x, y, z);
      walkMove(nx, nz, false);
    } else limit();
    sync();
  };

  /** Furniture moves, so the obstacles are refreshed whenever the item list has changed. */
  const refresh = () => {
    const { apartment, items, imported } = useStore.getState();
    if (!apartment || furnished === items) return;
    furnished = items;
    world.boxes = obstacleBoxes(apartment, items, (id) => getAsset(id, imported));
    grid = null;
  };

  const gridNow = () => {
    refresh();
    const a = useStore.getState().apartment!;
    return (grid ??= buildGrid(a, world));
  };

  /** A viewpoint's lens eases back to the walking one once the walker sets off. */
  const settleLens = (dt: number) => {
    const want = walkFov();
    if (Math.abs(camera.fov - want) < 0.05) return;
    camera.fov = THREE.MathUtils.damp(camera.fov, want, 5, dt);
    camera.updateProjectionMatrix();
  };

  /** One step on foot: slides along obstacles and, when `assist`, is eased through doorways. */
  const walkMove = (dx: number, dz: number, assist = true) => {
    refresh();
    if (assist) doorAssist(ways, camera.position.x, camera.position.z, dx, dz, nudge);
    else nudge.x = nudge.z = 0;
    walkBy(camera.position, dx + nudge.x, dz + nudge.z, world);
  };

  /** Zoom at (x, y); `amount` is ln(magnification). Orbit moves toward its focus, plan down to the pointer. */
  const zoom = (x: number, y: number, amount: number) => {
    if (mode() === 'orbit') {
      hold();
      magnify(rig, bounds, screen, x - rect.left, y - rect.top, amount);
      return show();
    }
    camera.updateMatrixWorld();
    setRay(x, y);
    const dir = ray.ray.direction;
    const distance = camera.position.y / Math.max(0.2, -dir.y);
    const step = distance * (1 - Math.exp(-amount));
    const next = camera.position.y + dir.y * step;
    if (next >= 5 && next <= 400) camera.position.addScaledVector(dir, step);
    sync();
  };

  /** Walking forward or back along the heading. */
  const stride = (metres: number) => {
    walkMove(-Math.sin(view.yaw) * metres, -Math.cos(view.yaw) * metres);
    sync();
  };

  // ---------------------------------------------------------------- flights

  const apply = (p: Pose) => {
    view.yaw = p.yaw;
    view.pitch = p.pitch;
    camera.position.copy(forwardOf(p.yaw, p.pitch, forward)).multiplyScalar(-p.height / (2 * halfTan(p.fov))).add(p.target);
    if (camera.fov !== p.fov) {
      camera.fov = p.fov;
      camera.updateProjectionMatrix();
    }
    sync();
  };

  const current = (): Pose => {
    const d = mode() === 'walk' ? 2 : depthOf(pivot);
    forwardOf(view.yaw, view.pitch, forward);
    const target = forward.clone().multiplyScalar(d).add(camera.position);
    return { target, yaw: view.yaw, pitch: view.pitch, height: 2 * d * halfTan(camera.fov), fov: camera.fov };
  };

  const go = (to: Pose, from: Pose = current(), instant = false) => {
    velocity.set(0, 0, 0);
    inertia = null;
    route = null;
    let flight: typeof fly = null;
    const done = () => {
      apply(to);
      pivot.copy(to.target);
      if (mode() === 'orbit') {
        clampFocus(bounds, rig.focus.copy(flight?.focus ?? to.focus ?? to.target));
        adopt(rig, camera.position, view.yaw, view.pitch);
        show();
      }
    };
    if (instant || reduced()) {
      fly = null;
      done();
    } else fly = flight = { from, to, t: 0, done };
    touchInput();
  };

  /** User input wins over a flight at once. */
  const takeOver = () => {
    route = null;
    if (!fly) return;
    velocity.set(0, 0, 0);
    // Half way to a plan view is not one, a walker cannot be left in mid air, and orbit must not be left
    // among the walls: finish those.
    if (mode() !== 'walk' || Math.abs(camera.position.y - EYE) > 0.3) fly.done();
    else {
      pivot.copy(fly.to.target);
      camera.fov = fly.to.fov;
      camera.updateProjectionMatrix();
    }
    fly = null;
  };

  const aspect = () => el.clientWidth / Math.max(1, el.clientHeight);

  /** The part of the canvas no toolbar covers, as fractions: its size, and how far its centre sits above the middle. */
  const openArea = () => {
    const canvas = el.getBoundingClientRect();
    let top = 0, bottom = 0;
    for (const bar of document.querySelectorAll('.app > :is(.project, .toolbar, .history, .daylight, .dock, .itembar)')) {
      const r = bar.getBoundingClientRect();
      if (!r.height) continue;
      if (r.top + r.height / 2 < canvas.top + canvas.height / 2) top = Math.max(top, r.bottom - canvas.top);
      else bottom = Math.max(bottom, canvas.bottom - r.top);
    }
    const height = Math.max(1, canvas.height);
    top /= height; bottom /= height;
    return { size: Math.max(0.4, 1 - top - bottom), rise: (bottom - top) / 2 };
  };

  const orbitHome = (a: Apartment): Pose => {
    const box = apartmentBounds(a);
    const size = box.getSize(new THREE.Vector3());
    const target = box.getCenter(new THREE.Vector3()).setY(FOCUS_HEIGHT);
    const open = openArea();
    const angle = Math.atan(halfTan(ORBIT_FOV) * Math.min(open.size, aspect()));
    const distance = (Math.hypot(size.x, size.z) / 2 / Math.sin(angle)) * 0.92;
    const direction = new THREE.Vector3(0.35, 0.85, 0.75).normalize();
    const pose = poseAt(direction.clone().multiplyScalar(distance).add(target), target, ORBIT_FOV);
    // Look a little below the middle, so the model rises clear of the bars; it still turns about its own centre.
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(direction, -direction.y).normalize();
    return { ...pose, target: target.clone().addScaledVector(up, -open.rise * pose.height), focus: target };
  };

  const planHome = (a: Apartment): Pose => {
    const box = apartmentBounds(a);
    const size = box.getSize(new THREE.Vector3());
    const target = box.getCenter(new THREE.Vector3()).setY(0);
    const open = openArea();
    const height = Math.max(size.z / open.size, size.x / aspect()) * 1.08;
    target.z += open.rise * height;
    return { target, yaw: 0, pitch: -Math.PI / 2, height, fov: PLAN_FOV };
  };

  /** A tall, narrow screen needs a taller lens, or walking feels like looking down a tube. */
  const walkFov = () => THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan(halfTan(60) / aspect())), 65, 82);

  const walkPose = (x: number, z: number, yaw: number): Pose => {
    const spot = nearestFree(gridNow(), x, z) ?? [x, z];
    const position = new THREE.Vector3(spot[0], EYE, spot[1]);
    return poseAt(position, forwardOf(yaw, WALK_PITCH, new THREE.Vector3()).multiplyScalar(2).add(position), walkFov());
  };

  /** Where to stand to see what is in the middle of the screen: a little back from it, in the same room. */
  const spotInView = (a: Apartment): [number, number] => {
    rect = el.getBoundingClientRect();
    const hit = cast(rect.left + rect.width / 2, rect.top + rect.height / 2);
    let lx = pivot.x, lz = pivot.z;
    if (hit) {
      lx = hitPoint.x + hitNormal.x * 0.4;
      lz = hitPoint.z + hitNormal.z * 0.4;
    }
    const room = roomAt(a, lx, lz);
    if (!room || room.outdoor) {
      const spot = a.viewpoints[0];
      const first = a.rooms[0]!;
      return spot ? [spot.position[0], spot.position[1]] : [first.polygon.reduce((s, p) => s + p[0], 0) / first.polygon.length, first.polygon.reduce((s, p) => s + p[1], 0) / first.polygon.length];
    }
    const g = gridNow();
    for (let back = 1.8; back > 0.2; back -= 0.2) {
      const x = lx + Math.sin(view.yaw) * back, z = lz + Math.cos(view.yaw) * back;
      const near = roomAt(a, x, z) === room ? nearestFree(g, x, z) : null;
      if (near && Math.hypot(near[0] - x, near[1] - z) < 0.15) return near;
    }
    return nearestFree(g, lx, lz, (p) => roomAt(a, p[0], p[1]) === room) ?? [lx, lz];
  };

  /** The orbit view to come back to: the one left behind, moved along if the walker has gone somewhere else. */
  const orbitReturn = (a: Apartment): Pose => {
    const base = saved ?? orbitHome(a);
    if (Number.isNaN(entered.x) || Math.hypot(camera.position.x - entered.x, camera.position.z - entered.z) < 0.6) return base;
    return { target: new THREE.Vector3(camera.position.x, FOCUS_HEIGHT, camera.position.z), yaw: view.yaw, pitch: Math.min(base.pitch, -0.8), height: base.height * 0.75, fov: ORBIT_FOV };
  };

  let pendingSpot: [number, number] | null = null;

  const enter = (next: CameraMode, previous: CameraMode, instant = false) => {
    const a = useStore.getState().apartment;
    if (!a) return;
    if (next === 'walk') {
      // Stay put if already indoors, else stand where the user was looking.
      const here = previous === 'walk' || (previous === 'orbit' && inside());
      const back = !here && !Number.isNaN(left.at.x) && camera.position.distanceTo(left.seen) < 0.05;
      const [x, z] = pendingSpot ?? (here ? [camera.position.x, camera.position.z] : back ? [left.at.x, left.at.z] : spotInView(a));
      const pose = walkPose(x, z, back && !pendingSpot ? left.yaw : view.yaw);
      pendingSpot = null;
      entered.copy(forwardOf(pose.yaw, pose.pitch, forward)).multiplyScalar(-2).add(pose.target);
      return go(pose, undefined, instant);
    }
    if (next === 'plan') return go(planHome(a), undefined, instant);
    const pose = previous === 'orbit' ? (saved ?? orbitHome(a)) : orbitReturn(a);
    const restored = pose === saved;
    if (previous === 'walk') {
      left.at.copy(camera.position);
      left.yaw = view.yaw;
      left.seen.copy(forwardOf(pose.yaw, pose.pitch, forward)).multiplyScalar(-pose.height / (2 * halfTan(pose.fov))).add(pose.target);
    }
    entered.x = NaN;
    go(pose, undefined, instant);
    if (restored && fly) fly.focus = savedFocus;
  };

  const flyTo = (id: string) => {
    const spot = useStore.getState().apartment?.viewpoints.find((v) => v.id === id);
    if (!spot) return;
    const fov = Math.min(90, THREE.MathUtils.radToDeg(2 * Math.atan(halfTan(spot.fov) / aspect())));
    const position = new THREE.Vector3(spot.position[0], spot.eyeHeight, spot.position[1]);
    entered.set(position.x, position.y, position.z);
    go(poseAt(position, new THREE.Vector3(spot.lookAt[0], spot.eyeHeight, spot.lookAt[1]), fov));
  };

  // ---------------------------------------------------------------- click to glide

  /** Where a click at x, y would walk to: the route there, or null if that is not somewhere to stand. */
  const destination = (x: number, y: number): Vec2 | null => {
    rect = el.getBoundingClientRect();
    const hit = cast(x, y);
    const a = useStore.getState().apartment;
    if (!hit || !a) return null;
    const from: Vec2 = [camera.position.x, camera.position.z];
    let to: Vec2 | null = null;
    // A click on a door, or through a doorway onto anything but floor, means "go through it".
    const floor = hitNormal.y > 0.7 && hitPoint.y < 0.1;
    const reach = ray.ray.origin.distanceTo(hitPoint);
    const door = floor && hit.kind !== 'opening' ? undefined : ways.find((p) => {
      const { origin: o, direction: d } = ray.ray;
      const across = d.x * p.normal[0] + d.z * p.normal[1];
      if (Math.abs(across) < 0.05) return false;
      const t = -((o.x - p.origin[0]) * p.normal[0] + (o.z - p.origin[1]) * p.normal[1]) / across;
      const s = (o.x + d.x * t - p.origin[0]) * p.dir[0] + (o.z + d.z * t - p.origin[1]) * p.dir[1];
      const height = o.y + d.y * t;
      // An open leaf stands a door's width off the wall.
      return t > 0.2 && t < reach + (hit.kind === 'opening' ? 1.1 : 0.15) && s > p.from - 0.1 && s < p.to + 0.1 && height > 0 && height < 2.1;
    });
    if (door) {
      // Through the door and a step beyond.
      const mid = (door.from + door.to) / 2;
      const side = Math.sign((from[0] - door.origin[0]) * door.normal[0] + (from[1] - door.origin[1]) * door.normal[1]) || 1;
      const beyond = -side * (door.half + 0.7);
      to = [door.origin[0] + door.dir[0] * mid + door.normal[0] * beyond, door.origin[1] + door.dir[1] * mid + door.normal[1] * beyond];
    } else if (floor) to = [hitPoint.x, hitPoint.z];
    if (!to || !roomAt(a, to[0], to[1])) return null;
    // Somewhere else entirely would be a surprise, hence the short reach.
    return reachable(gridNow(), from, to, 0.9);
  };

  const startRoute = (points: Vec2[]) => {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
    const total = lengths[lengths.length - 1]!;
    if (reduced()) {
      const end = points[points.length - 1]!;
      camera.position.set(end[0], EYE, end[1]);
      sync();
    } else {
      // Arriving in another room, look into it rather than at the wall the path happens to point to.
      const a = useStore.getState().apartment!;
      const end = points[points.length - 1]!, prior = points[points.length - 2]!;
      const moved = roomAt(a, points[0]![0], points[0]![1]) !== roomAt(a, end[0], end[1]);
      const face = moved ? openYaw(gridNow(), end, Math.atan2(prior[0] - end[0], prior[1] - end[1])) : null;
      route = { points, lengths, t: 0, seconds: THREE.MathUtils.clamp(total / 2.4, 0.35, 4), face };
    }
    touchInput();
  };

  const along = (distance: number, out: THREE.Vector3) => {
    const { points, lengths } = route!;
    let i = 1;
    while (i < points.length - 1 && lengths[i]! < distance) i++;
    const k = THREE.MathUtils.clamp((distance - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]! || 1), 0, 1);
    return out.set(THREE.MathUtils.lerp(points[i - 1]![0], points[i]![0], k), camera.position.y, THREE.MathUtils.lerp(points[i - 1]![1], points[i]![1], k));
  };

  const followRoute = (dt: number) => {
    const r = route!;
    r.t = Math.min(1, r.t + dt / r.seconds);
    const total = r.lengths[r.lengths.length - 1]!;
    const done = total * r.t * r.t * (3 - 2 * r.t);
    along(done, camera.position);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, EYE, 6, dt);
    // Turn gently to face the way being walked.
    along(Math.min(total, done + 0.9), under);
    const dx = under.x - camera.position.x, dz = under.z - camera.position.z;
    if (r.face !== null && r.t > 0.6) {
      // Spread the turn over what is left so it ends exactly there.
      const turn = Math.atan2(Math.sin(r.face - view.yaw), Math.cos(r.face - view.yaw));
      view.yaw += turn * Math.min(1, dt / Math.max(dt, (1 - r.t) * r.seconds));
      view.pitch = THREE.MathUtils.damp(view.pitch, WALK_PITCH, 3, dt);
    } else if (total > 1 && Math.hypot(dx, dz) > 0.25) {
      const turn = Math.atan2(Math.sin(Math.atan2(-dx, -dz) - view.yaw), Math.cos(Math.atan2(-dx, -dz) - view.yaw));
      view.yaw += turn * (1 - Math.exp(-4 * dt));
      view.pitch = THREE.MathUtils.damp(view.pitch, WALK_PITCH, 3, dt);
    }
    settleLens(dt);
    sync();
    touchInput();
    if (r.t >= 1) route = null;
  };

  // ---------------------------------------------------------------- floor cursor

  const cursor = new THREE.Group();
  cursor.userData.helper = true;
  cursor.visible = false;
  const rings = ([[0.12, 0.17, '#ffffff', 0.95], [0.17, 0.21, '#1d2430', 0.6], [0.095, 0.12, '#1d2430', 0.6]] as const).map(([inner, outer, color, opacity]) => {
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 40).rotateX(-Math.PI / 2), material);
    mesh.userData.helper = true;
    cursor.add(mesh);
    return { mesh, color: new THREE.Color(color) };
  });
  const pointing = { x: 0, y: 0, dirty: false, over: false };

  const drawCursor = () => {
    if (sceneRefs.scene && cursor.parent !== sceneRefs.scene) sceneRefs.scene.add(cursor);
    if (mode() !== 'walk' || !pointing.over || pointerClaim.active || drag?.started || route || fly || keys.size || !live() || useStore.getState().draggingAssetId) {
      cursor.visible = false;
      return;
    }
    if (pointing.dirty) {
      pointing.dirty = false;
      const to = destination(pointing.x, pointing.y);
      cursor.visible = !!to;
      if (to) cursor.position.set(to[0], 0.02, to[1]);
    }
    for (const r of rings) (r.mesh.material as THREE.MeshBasicMaterial).color.copy(r.color).multiplyScalar(1.1 / sceneRefs.exposure);
  };

  // ---------------------------------------------------------------- doors

  /** Door leaves in the shell, swung or slid open as the walker comes up to them. */
  let doors: { passage: Passage; leaves: { node: THREE.Object3D; closed: number; open: number }[]; t: number; wanted: boolean }[] = [];
  let doorShell: THREE.Group | null = null;
  const collectDoors = () => {
    doorShell = sceneRefs.shell;
    doors = [];
    doorShell?.traverse((object) => {
      if (object.userData.kind !== 'opening') return;
      const passage = ways.find((p) => p.openingId === object.userData.openingId && p.wallId === object.userData.wallId);
      const nodes = object.children.filter((c) => c.userData.dynamic && c.userData.leaf);
      if (!passage || !nodes.length) return;
      let leaves: { node: THREE.Object3D; closed: number; open: number }[];
      if (passage.sliding) {
        const centres = nodes.map((n) => n.userData.centre as number);
        const stack = passage.hinge === 'start' ? Math.min(...centres) : Math.max(...centres);
        leaves = nodes.map((node, i) => ({ node, closed: node.position.x, open: node.position.x + stack - centres[i]! }));
      } else {
        leaves = nodes.map((node) => ({
          node, closed: node.rotation.y,
          open: (node.userData.swing as number) * THREE.MathUtils.degToRad(Math.max(95, node.userData.openAngle as number)),
        }));
      }
      doors.push({ passage, leaves, t: 0, wanted: false });
    });
  };

  const moveDoors = (dt: number) => {
    if (doorShell !== sceneRefs.shell) collectDoors();
    const walking = mode() === 'walk' && !fly;
    const fx = -Math.sin(view.yaw), fz = -Math.cos(view.yaw);
    for (const d of doors) {
      // A route opens what it is about to pass.
      let wanted = walking && doorWanted(d.passage, camera.position.x, camera.position.z, fx, fz, d.wanted);
      if (walking && route) {
        for (let ahead = 0.3; ahead < 2 && !wanted; ahead += 0.3) {
          const total = route.lengths[route.lengths.length - 1]!;
          along(Math.min(total, total * route.t * route.t * (3 - 2 * route.t) + ahead), under);
          wanted = doorWanted(d.passage, under.x, under.z, 0, 0, false);
        }
      }
      d.wanted = wanted;
      const target = wanted ? 1 : 0;
      if (d.t === target) continue;
      d.t = reduced() ? target : THREE.MathUtils.clamp(d.t + (wanted ? dt : -dt) / 0.4, 0, 1);
      const k = d.t * d.t * (3 - 2 * d.t);
      for (const leaf of d.leaves) {
        const value = THREE.MathUtils.lerp(leaf.closed, leaf.open, k);
        if (d.passage.sliding) leaf.node.position.x = value;
        else leaf.node.rotation.y = value;
      }
      // Keeps the frames coming until the door is at rest. Lighting is deliberately left alone.
      touchInput();
    }
  };

  /** Glide to a good view of the surface under the pointer. */
  const glideTo = (x: number, y: number) => {
    // Walking uses single clicks.
    if (mode() === 'walk') return;
    rect = el.getBoundingClientRect();
    const hit = cast(x, y);
    if (!hit) return;
    const point = hitPoint.clone();
    const m = mode();
    if (m === 'plan') {
      const p = current();
      return go({ ...p, target: point.setY(0), height: Math.max(3, p.height / 2) });
    }
    // A floor is an invitation to go and stand there: that is what walking is for.
    if (hit.kind === 'floor' && !hit.itemId) {
      pendingSpot = [point.x, point.z];
      return useStore.getState().set({ cameraMode: 'walk' });
    }
    // Anything else becomes the focus, seen from the same angle and a little closer.
    lookAt(point, rig.offset.length() * 0.6);
  };

  /** Glides the orbit view to centre on a point, keeping its angle. */
  const lookAt = (point: THREE.Vector3, distance: number) => {
    hold();
    const target = clampFocus(bounds, point.clone());
    const pitch = Math.min(view.pitch, -0.5);
    // Far enough for the eye to clear the walls at this angle.
    const clear = (bounds.ceiling + 0.35 - target.y) / -Math.sin(pitch);
    const d = THREE.MathUtils.clamp(distance, Math.max(MIN_DISTANCE, clear), bounds.maxDistance);
    go({ target, yaw: view.yaw, pitch, height: 2 * d * halfTan(ORBIT_FOV), fov: ORBIT_FOV });
  };

  /** F: frame the selected item, else everything. */
  const frame = () => {
    const { apartment, selectedId } = useStore.getState();
    if (!apartment) return;
    const m = mode();
    const root = selectedId ? sceneRefs.items.get(selectedId) : undefined;
    const home = m === 'plan' ? planHome(apartment) : orbitHome(apartment);
    if (!root) {
      if (m === 'walk') return;
      if (m === 'plan') return go(home);
      return go({ ...home, yaw: view.yaw, pitch: THREE.MathUtils.clamp(view.pitch, -1.3, -0.5) });
    }
    const box = new THREE.Box3().setFromObject(root);
    const target = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const p = current();
    if (m === 'plan') return go({ ...p, target: target.setY(0), height: Math.max(2.5, size * 2) });
    const distance = Math.max(1.2, size / (2 * halfTan(camera.fov) * Math.min(1, aspect())) * 1.3);
    if (m === 'walk') {
      const position = camera.position.clone();
      return go(poseAt(position, target, camera.fov));
    }
    lookAt(target, distance);
  };

  const home = () => {
    const a = useStore.getState().apartment;
    if (!a) return;
    saved = null;
    if (mode() !== 'walk') return enter(mode(), mode());
    const spot = a.viewpoints[0];
    if (spot) flyTo(spot.id);
  };

  // ---------------------------------------------------------------- pointers

  interface Touch { x: number; y: number }
  const touches = new Map<number, Touch>();
  let drag: { id: number; kind: Gesture; x: number; y: number; time: number; started: boolean; depth: number } | null = null;
  /** A press that may turn out to be a click or tap. */
  let tap: { id: number; x: number; y: number; time: number; selected: boolean } | null = null;
  const pinch = { x: 0, y: 0, span: 1, angle: 0, active: false, kind: null as TwoFingerKind | null };
  /** Fingers heard from since the pair was last judged. */
  const reported = new Set<number>();
  let space = false;
  let hover = false;
  const speed = { x: 0, y: 0 };
  let inertia: { kind: Gesture; depth: number; x: number; y: number; age: number } | null = null;

  const startDrag = (e: PointerEvent, kind: Gesture) => {
    drag = { id: e.pointerId, kind, x: e.clientX, y: e.clientY, time: e.timeStamp, started: false, depth: 3 };
    speed.x = speed.y = 0;
    el.setPointerCapture(e.pointerId);
  };

  const spread = () => {
    const [p, q] = [...touches.values()] as [Touch, Touch];
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, span: Math.hypot(q.x - p.x, q.y - p.y) || 1, angle: Math.atan2(q.y - p.y, q.x - p.x) };
  };

  const twoFingers = () => {
    const s = spread();
    const m = mode();
    const dx = s.x - pinch.x, dy = s.y - pinch.y;
    const amount = Math.log(s.span / pinch.span);
    if (m === 'walk') {
      pan(dx, dy, depthOf(pivot));
      stride(amount * 2);
    } else if (m === 'plan') {
      zoom(pinch.x, pinch.y, amount);
      pan(dx, dy, camera.position.y);
    } else {
      if (!pinch.kind) return;
      if (pinch.kind === 'zoom') zoom(s.x, s.y, amount);
      else if (pinch.kind === 'turn') orbit(dx, dy);
      else {
        // Twisting turns the model with the fingers.
        hold();
        rig.yaw += turnBetween(pinch.angle, s.angle);
        show();
      }
    }
    Object.assign(pinch, s);
  };

  const onDown = (e: PointerEvent) => {
    if (!live()) return;
    takeOver();
    inertia = null;
    rect = el.getBoundingClientRect();
    pointing.over = e.pointerType === 'mouse';
    const s = useStore.getState();
    // With something selected, the first click just deselects it.
    tap = e.button === 0 && e.isPrimary && !pointerClaim.active && !e.shiftKey && !space && !s.draggingAssetId
      ? { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, selected: !!s.selectedId && !s.furnitureLocked }
      : null;
    if (e.pointerType === 'touch') {
      // Counted even when furniture has claimed the finger: a second one then turns or zooms the view instead.
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointerClaim.active) return;
      if (touches.size === 2) {
        drag = null;
        tap = null;
        const s = spread();
        grabAt(s.x, s.y);
        Object.assign(pinch, s, { active: true, kind: null });
        reported.clear();
        el.setPointerCapture(e.pointerId);
        return;
      }
      if (touches.size > 2) return;
    }
    // Furniture has already claimed its presses (Interaction listens in the capture phase).
    if (pointerClaim.active) return;
    const m = mode();
    const panning = e.button === 1 || e.button === 2 || (e.button === 0 && (e.shiftKey || space));
    if (e.button === 1) e.preventDefault();
    if (panning) startDrag(e, 'pan');
    else if (e.button === 0) startDrag(e, m === 'walk' ? 'look' : m === 'plan' || e.pointerType === 'touch' ? 'pan' : 'orbit');
  };

  /** Space+drag pans even when it starts on furniture, so it has to be taken before the canvas sees it. */
  const onDownEarly = (e: PointerEvent) => {
    if (!space || e.button !== 0 || e.target !== el || !live()) return;
    e.stopPropagation();
    takeOver();
    inertia = null;
    rect = el.getBoundingClientRect();
    startDrag(e, 'pan');
  };

  const onMove = (e: PointerEvent) => {
    if (!live()) return;
    if (touches.has(e.pointerId)) {
      const t = touches.get(e.pointerId)!;
      if (pinch.active && !pinch.kind) {
        // Fingers report one after the other, and halfway through a pinch looks like a drag. So judge only once a finger
        // reports again, when the other has had its turn, and start from there without a jump.
        if (reported.has(e.pointerId)) {
          reported.clear();
          const s = spread();
          pinch.kind = classifyFingers(pinch, s);
          if (pinch.kind) Object.assign(pinch, s);
        }
        reported.add(e.pointerId);
      }
      t.x = e.clientX;
      t.y = e.clientY;
      if (touches.size >= 2 && pinch.active) {
        twoFingers();
        touchInput();
        return;
      }
    }
    if (e.pointerType === 'mouse') {
      pointing.x = e.clientX;
      pointing.y = e.clientY;
      pointing.over = true;
      pointing.dirty = true;
    }
    if (!drag || e.pointerId !== drag.id || pointerClaim.active) return;
    if (!drag.started) {
      // A finger wobbles more than a mouse.
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= (e.pointerType === 'touch' ? TOUCH_SLOP : DRAG_PX)) return;
      tap = null;
      drag.started = true;
      // Pick the pivot only once this really is a drag, using where the press began.
      if (drag.kind !== 'look' && mode() !== 'orbit') {
        grabAt(drag.x, drag.y);
        drag.depth = depthOf(pivot);
      }
      el.style.cursor = 'grabbing';
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (drag.kind === 'orbit') orbit(dx, dy);
    else if (drag.kind === 'pan' && mode() === 'orbit') slideBy(drag.x, drag.y, dx, dy);
    else if (drag.kind === 'pan') pan(dx, dy, drag.depth);
    else {
      turnBy(view, dx, dy, camera.fov, rect.height);
      sync();
    }
    const dt = Math.max(8, e.timeStamp - drag.time) / 1000;
    speed.x += (dx / dt - speed.x) * 0.6;
    speed.y += (dy / dt - speed.y) * 0.6;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.time = e.timeStamp;
    touchInput();
  };

  const onUp = (e: PointerEvent) => {
    if (tap && e.pointerId === tap.id && e.type === 'pointerup' && mode() === 'walk' && !tap.selected && e.timeStamp - tap.time < 500
      && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= (e.pointerType === 'touch' ? TOUCH_SLOP : DRAG_PX)
      // Tapping furniture selects it (see Interaction.tsx).
      && !(e.pointerType === 'touch' && !useStore.getState().furnitureLocked && cast(e.clientX, e.clientY)?.itemId)) {
      const to = destination(e.clientX, e.clientY);
      const points = to && findPath(gridNow(), [camera.position.x, camera.position.z], to);
      if (points && points.length > 1) startRoute(points);
    }
    tap = null;
    pointing.dirty = true;
    if (touches.delete(e.pointerId) && pinch.active) {
      if (touches.size < 2) pinch.active = false;
      // Another pair of fingers carries on from where it is.
      else Object.assign(pinch, spread());
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.started) {
      el.style.cursor = '';
      // A little coast after a flick, none if the pointer had already stopped.
      if (e.type === 'pointerup' && drag.kind !== 'look' && e.timeStamp - drag.time < 50 && Math.hypot(speed.x, speed.y) > 80 && !reduced())
        inertia = { kind: drag.kind, depth: drag.depth, x: drag.x, y: drag.y, age: 0 };
    }
    drag = null;
  };

  // ---------------------------------------------------------------- wheel, gestures, keys

  let wheel: WheelMemory | null = null;
  const scroll = { time: -1e9, x: 0, y: 0, depth: 3 };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (!live()) return;
    takeOver();
    inertia = null;
    rect = el.getBoundingClientRect();
    const kind: WheelKind = classifyWheel(
      { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, wheelDeltaY: (e as unknown as { wheelDeltaY?: number }).wheelDeltaY, timeStamp: e.timeStamp },
      wheel,
    );
    wheel = { kind, time: e.timeStamp };
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? rect.height : 1;
    const dx = e.deltaX * unit;
    const dy = e.deltaY * unit;
    const m = mode();
    if (kind === 'trackpad') {
      if (e.shiftKey && m !== 'plan') {
        if (m === 'walk') {
          // The same way round as dragging: the picture follows the fingers.
          view.yaw -= dx * 0.003;
          view.pitch = THREE.MathUtils.clamp(view.pitch - dy * 0.003, -1.3, 1.3);
          sync();
        } else orbit(-dx, -dy);
      } else if (m === 'walk') {
        // Fingers sideways strafe; up and down walk, the same way as the mouse wheel.
        if (e.timeStamp - scroll.time > 180) {
          grabAt(e.clientX, e.clientY);
          scroll.depth = depthOf(pivot);
        }
        pan(-dx, 0, scroll.depth);
        stride(-dy * 0.006);
      } else if (m === 'orbit') slideBy(e.clientX, e.clientY, -dx, -dy);
      else {
        if (e.timeStamp - scroll.time > 180 || Math.hypot(e.clientX - scroll.x, e.clientY - scroll.y) > 3) {
          grabAt(e.clientX, e.clientY);
          scroll.depth = depthOf(pivot);
          scroll.x = e.clientX;
          scroll.y = e.clientY;
        }
        pan(-dx, -dy, scroll.depth);
      }
      scroll.time = e.timeStamp;
    } else {
      // Every mouse notch is the same 10 % (their reported size varies wildly); pinch deltas are small and frequent.
      const delta = dy || dx;
      const felt = kind === 'mouse' ? -Math.sign(delta) * 0.1 : THREE.MathUtils.clamp(-delta * 0.01, -0.2, 0.2);
      if (m === 'walk') stride(felt * 2.2);
      else zoom(e.clientX, e.clientY, felt);
    }
    touchInput();
  };

  let gestureScale = 1;
  const onGesture = (event: Event) => {
    event.preventDefault();
    const e = event as Event & { scale: number; clientX: number; clientY: number };
    if (e.type === 'gesturestart') gestureScale = 1;
    // Touch screens report the same pinch as pointers, which already handle it.
    if (e.type !== 'gesturechange' || touches.size || !live()) return;
    takeOver();
    rect = el.getBoundingClientRect();
    const amount = Math.log(e.scale / gestureScale);
    gestureScale = e.scale;
    if (mode() === 'walk') stride(amount * 2);
    else zoom(e.clientX, e.clientY, amount);
    touchInput();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !live() || inUi(e.target)) return;
    if (e.code === 'Space') {
      // A focused button keeps Space unless the pointer is over the view.
      if (!hover && e.target !== document.body) return;
      space = true;
      e.preventDefault();
    } else if (e.key === 'Shift') keys.add('Shift');
    else if (e.code === 'KeyF') frame();
    else if (e.code === 'Home') home();
    else if (KEYS.has(e.code)) {
      route = null;
      const walking = mode() === 'walk';
      if (!walking && /^Key[WASDQE]$/.test(e.code)) return;
      takeOver();
      inertia = null;
      keys.add(e.code);
      touchInput();
    } else return;
    if (e.code !== 'Space' && e.key !== 'Shift') e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') space = false;
    keys.delete(e.key === 'Shift' ? 'Shift' : e.code);
  };
  const onBlur = () => {
    keys.clear();
    space = false;
    touches.clear();
    pinch.active = false;
    drag = null;
  };

  const onContext = (e: Event) => e.preventDefault();
  const onDouble = (e: MouseEvent) => {
    if (live() && e.button === 0 && !useStore.getState().draggingAssetId) glideTo(e.clientX, e.clientY);
  };
  const onEnter = () => (hover = true);
  const onLeave = () => {
    hover = false;
    pointing.over = false;
  };

  const axisOf = (plus: string, plus2: string, minus: string, minus2: string) =>
    (keys.has(plus) || keys.has(plus2) ? 1 : 0) - (keys.has(minus) || keys.has(minus2) ? 1 : 0);

  const keyboard = (dt: number) => {
    const x = axisOf('ArrowRight', 'KeyD', 'ArrowLeft', 'KeyA');
    const y = axisOf('ArrowUp', 'KeyW', 'ArrowDown', 'KeyS');
    const z = axisOf('Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract');
    const boost = keys.has('Shift') ? 1.8 : 1;
    if (mode() === 'walk') {
      const up = axisOf('KeyE', 'KeyE', 'KeyQ', 'KeyQ');
      const sx = THREE.MathUtils.clamp(x + navigation.stick.x, -1, 1);
      const sy = THREE.MathUtils.clamp(y + navigation.stick.y, -1, 1);
      under.set(sx, 0, -sy);
      // Diagonals are no faster; a half-pushed stick walks slowly.
      if (under.lengthSq() > 1) under.normalize();
      under.multiplyScalar(WALK_SPEED * (keys.has('Shift') ? RUN : 1)).applyAxisAngle(THREE.Object3D.DEFAULT_UP, view.yaw);
      velocity.lerp(under, 1 - Math.exp(-14 * dt));
      if (velocity.lengthSq() < 1e-4) velocity.set(0, 0, 0);
      const moving = velocity.lengthSq() > 0;
      if (moving || up) {
        if (up) camera.position.y = THREE.MathUtils.clamp(camera.position.y + up * dt, 0.5, 2.3);
        else if (sx || sy) camera.position.y = THREE.MathUtils.damp(camera.position.y, EYE, 4, dt);
        walkMove(velocity.x * dt, velocity.z * dt);
        settleLens(dt);
        sync();
        touchInput();
      }
      if (z) {
        stride(z * WALK_SPEED * dt);
        touchInput();
      }
    } else if (x || y || z) {
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      if (z) zoom(cx, cy, z * 1.4 * boost * dt);
      if (x || y) {
        const step = rect.height * 0.6 * boost * dt;
        if (mode() === 'orbit') slideBy(cx, cy, -x * step, y * step);
        else pan(-x * step, y * step, camera.position.y);
      }
      touchInput();
    }
  };

  // ---------------------------------------------------------------- dollhouse

  let shell: THREE.Group | null = null;
  const opening: { object: THREE.Object3D; wall: WallPlan | null; hidden: boolean }[] = [];
  const collect = (a: Apartment) => {
    for (const o of opening) o.object.visible = true;
    opening.length = 0;
    shell = sceneRefs.shell;
    shell?.traverse((object) => {
      const data = object.userData;
      if (data.kind === 'ceiling') opening.push({ object, wall: null, hidden: false });
      else if (data.kind === 'wall') {
        const source = a.walls.find((w) => w.id === data.wallId);
        if (!source) return;
        const wall: WallPlan = { a: source.start, b: source.end, out: outward(a, source.id, data.normalLeft as Vec2, data.midpoint as Vec2) };
        opening.push({ object, wall, hidden: false });
      }
    });
  };

  const openUp = () => {
    const a = useStore.getState().apartment;
    if (!a) return;
    if (shell !== sceneRefs.shell) collect(a);
    const m = mode();
    const indoors = inside();
    for (const o of opening) {
      let hide = false;
      if (m === 'plan') hide = !o.wall;
      // Orbit looks down from above the walls, so every ceiling goes.
      else if (m === 'orbit') hide = o.wall ? wallHidden(o.wall, camera.position, o.hidden) : true;
      o.hidden = hide;
      o.object.visible = !hide;
    }
    const near = indoors ? 0.02 : 0.05;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  };

  // ---------------------------------------------------------------- frame

  const update = (delta: number) => {
    const dt = Math.min(delta, 0.05);
    if (fly) {
      fly.t = Math.min(1, fly.t + dt / FLY_SECONDS);
      const k = fly.t * fly.t * (3 - 2 * fly.t);
      const { from, to } = fly;
      pivot.copy(from.target).lerp(to.target, k);
      const height = THREE.MathUtils.lerp(from.height, to.height, k);
      const fov = THREE.MathUtils.lerp(from.fov, to.fov, k);
      view.yaw = from.yaw + Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw)) * k;
      view.pitch = THREE.MathUtils.lerp(from.pitch, to.pitch, k);
      camera.position.copy(forwardOf(view.yaw, view.pitch, forward)).multiplyScalar(-height / (2 * halfTan(fov))).add(pivot);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      sync();
      touchInput();
      if (fly.t >= 1) {
        const done = fly.done;
        fly = null;
        done();
      }
    } else {
      const stick = mode() === 'walk' && (navigation.stick.x !== 0 || navigation.stick.y !== 0);
      if (stick) route = null;
      if (keys.size || stick || velocity.lengthSq() > 0) keyboard(dt);
      if (route) followRoute(dt);
      if (inertia) {
        const decay = Math.exp(-dt / TAU);
        const travel = TAU * (1 - decay);
        if (inertia.kind === 'orbit') orbit(speed.x * travel, speed.y * travel);
        else if (mode() === 'orbit') slideBy(inertia.x, inertia.y, speed.x * travel, speed.y * travel);
        else pan(speed.x * travel, speed.y * travel, inertia.depth);
        speed.x *= decay;
        speed.y *= decay;
        inertia.age += dt;
        if (inertia.age >= COAST || Math.hypot(speed.x, speed.y) < 15) inertia = null;
        touchInput();
      }
    }
    if (mode() === 'walk') sceneRefs.target.copy(forwardOf(view.yaw, view.pitch, forward)).multiplyScalar(2).add(camera.position);
    else sceneRefs.target.copy(mode() === 'orbit' ? rig.focus : pivot);
    openUp();
    moveDoors(dt);
    drawCursor();
    if (navigation.moving && performance.now() - navigation.lastInput > SETTLE_MS) navigation.moving = false;
  };

  // ---------------------------------------------------------------- store

  const load = (a: Apartment) => {
    ways = passages(a);
    world = { walls: barriers(a, ways), boxes: [] };
    furnished = null;
    grid = null;
    route = null;
    entered.x = NaN;
    left.at.x = NaN;
    doorShell = null;
    const box = apartmentBounds(a);
    box.getCenter(center);
    radius = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    Object.assign(bounds, {
      minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z,
      ceiling: Math.max(...a.rooms.map((r) => r.ceilingHeight ?? a.defaults.ceilingHeight)),
    });
    const home = orbitHome(a);
    bounds.maxDistance = (2.5 * home.height) / (2 * halfTan(ORBIT_FOV));
    pivot.copy(center).setY(FOCUS_HEIGHT);
    rig.focus.copy(pivot);
    placed.x = NaN;
    saved = null;
    shell = null;
  };

  const connect = () => {
    let { cameraMode: lastMode, viewpointNonce: lastNonce, apartment: lastApartment, selectedId: lastSelected } = useStore.getState();
    if (lastApartment) {
      rect = el.getBoundingClientRect();
      load(lastApartment);
      enter(lastMode, lastMode, true);
    }
    const remember = (previous: CameraMode) => {
      if (previous !== 'orbit' || fly) return;
      const d = depthOf(pivot);
      forwardOf(view.yaw, view.pitch, forward);
      saved = poseAt(camera.position, forward.clone().multiplyScalar(d).add(camera.position), camera.fov);
    };
    const unsubscribe = useStore.subscribe((s) => {
      if (s.selectedId !== lastSelected) {
        lastSelected = s.selectedId;
        const item = s.items.find((i) => i.id === s.selectedId);
        // Turning now goes about the selected piece; the view itself does not move.
        if (item && s.cameraMode === 'orbit' && !fly) refocus(item.position[0], item.position[1] + item.dims[1] / 2, item.position[2]);
      }
      if (s.apartment !== lastApartment) {
        lastApartment = s.apartment;
        lastMode = s.cameraMode;
        lastNonce = s.viewpointNonce;
        if (s.apartment) {
          load(s.apartment);
          enter(s.cameraMode, s.cameraMode, true);
        }
      } else if (s.viewpointNonce !== lastNonce) {
        lastNonce = s.viewpointNonce;
        const previous = lastMode;
        lastMode = 'walk';
        remember(previous);
        inertia = null;
        if (s.viewpointId) flyTo(s.viewpointId);
        if (s.cameraMode !== 'walk') s.set({ cameraMode: 'walk' });
      } else if (s.cameraMode !== lastMode) {
        const previous = lastMode;
        lastMode = s.cameraMode;
        if (previous === 'orbit' && !fly) savedFocus.copy(rig.focus);
        remember(previous);
        inertia = null;
        keys.clear();
        velocity.set(0, 0, 0);
        enter(s.cameraMode, previous);
      }
    });

    const parent = el.parentElement;
    const touchAction = el.style.touchAction;
    el.style.touchAction = 'none';
    const passive = { passive: false };
    const gestures = ['gesturestart', 'gesturechange', 'gestureend'];
    el.addEventListener('pointerdown', onDown);
    parent?.addEventListener('pointerdown', onDownEarly, true);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('wheel', onWheel, passive);
    el.addEventListener('contextmenu', onContext);
    el.addEventListener('dblclick', onDouble);
    for (const g of gestures) el.addEventListener(g, onGesture, passive);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      unsubscribe();
      el.style.touchAction = touchAction;
      el.removeEventListener('pointerdown', onDown);
      parent?.removeEventListener('pointerdown', onDownEarly, true);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', onContext);
      el.removeEventListener('dblclick', onDouble);
      for (const g of gestures) el.removeEventListener(g, onGesture);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      for (const o of opening) o.object.visible = true;
      for (const d of doors) for (const leaf of d.leaves) {
        if (d.passage.sliding) leaf.node.position.x = leaf.closed;
        else leaf.node.rotation.y = leaf.closed;
      }
      cursor.removeFromParent();
      for (const r of rings) {
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
      }
      navigation.moving = false;
    };
  };

  return { connect, update };
}
