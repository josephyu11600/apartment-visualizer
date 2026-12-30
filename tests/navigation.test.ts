import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { apartmentBounds, roomAt } from '../src/apartment/geometry';
import {
  adopt, createOrbit, FOCUS_HEIGHT, floorAt, magnify, MIN_DISTANCE, orbitCamera, PITCH_FLAT, PITCH_STEEP, slide, turn, type Bounds, type Orbit,
} from '../src/scene/navigationOrbit';
import { Apartment } from '../src/apartment/schema';
import { barriers, buildGrid, doorAssist, findPath, obstacleBoxes, passages, walkBy, type World } from '../src/scene/navigationWalk';
import {
  classifyFingers, classifyWheel, forwardOf, panBy, turnBy, wallHidden,
  type View, type WallPlan, type WheelKind, type WheelSample,
} from '../src/scene/navigation';

const wheel = (patch: Partial<WheelSample>): WheelSample => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, timeStamp: 1000, ...patch });
const kind = (patch: Partial<WheelSample>, prev: { kind: WheelKind; time: number } | null = null) => classifyWheel(wheel(patch), prev);

describe('classifyWheel', () => {
  it('spots a mouse wheel', () => {
    expect(kind({ deltaY: 100, wheelDeltaY: -120 })).toBe('mouse');
    expect(kind({ deltaY: 3, deltaMode: 1 })).toBe('mouse');
    expect(kind({ deltaY: 4.000244140625, wheelDeltaY: -120 })).toBe('mouse');
    expect(kind({ deltaY: -120 })).toBe('mouse');
  });
  it('spots a trackpad', () => {
    expect(kind({ deltaY: 2, wheelDeltaY: -6 })).toBe('trackpad');
    expect(kind({ deltaY: 60, wheelDeltaY: -180 })).toBe('trackpad');
    expect(kind({ deltaX: 3, deltaY: 8 })).toBe('trackpad');
    expect(kind({ deltaY: 1.5 })).toBe('trackpad');
  });
  it('treats ctrl+wheel as a pinch', () => expect(kind({ deltaY: -2.3, ctrlKey: true })).toBe('pinch'));
  it('keeps one device through a gesture, but not across a pause', () => {
    const prev = { kind: 'trackpad' as const, time: 900 };
    expect(kind({ deltaY: 120 }, prev)).toBe('trackpad');
    expect(kind({ deltaY: 120, timeStamp: 2000 }, prev)).toBe('mouse');
  });
});

describe('classifyFingers', () => {
  const from = { x: 200, y: 300, span: 120, angle: 3.1 };
  it('waits until it is clear', () => expect(classifyFingers(from, { ...from, x: 204, span: 126 })).toBeNull());
  it('tells a pinch from a drag, whichever there is more of', () => {
    expect(classifyFingers(from, { ...from, span: 150, y: 306 })).toBe('zoom');
    expect(classifyFingers(from, { ...from, span: 90 })).toBe('zoom');
    expect(classifyFingers(from, { ...from, span: 126, y: 320 })).toBe('turn');
  });
  it('takes one finger moving beside a resting one for a pinch or a twist', () => {
    expect(classifyFingers(from, { ...from, x: 210, span: 140 })).toBe('zoom');
    expect(classifyFingers(from, { ...from, y: 310, angle: from.angle + 20 / 120 })).toBe('twist');
  });
  it('spots a twist, also across the half turn', () => {
    expect(classifyFingers(from, { ...from, angle: -2.9 })).toBe('twist');
    expect(classifyFingers(from, { ...from, angle: 3.1 - 2 * Math.PI })).toBeNull();
  });
});

const FOV = 45, H = 900, W = 1440;
/** Screen pixel of a world point. */
function project(view: View, p: THREE.Vector3) {
  const camera = new THREE.PerspectiveCamera(FOV, W / H);
  camera.position.copy(view.position);
  camera.rotation.set(view.pitch, view.yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  const v = p.clone().project(camera);
  return new THREE.Vector2(((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H);
}
const start = (): View => ({ position: new THREE.Vector3(4, 6, 8), yaw: 0.4, pitch: -0.6 });
const orbitPitch = (o: Orbit, b: Bounds) => orbitCamera({ ...o }, b, new THREE.Vector3());
const depth = (v: View, p: THREE.Vector3) => p.clone().sub(v.position).dot(forwardOf(v.yaw, v.pitch, new THREE.Vector3()));

describe('camera moves', () => {
  const point = new THREE.Vector3(1, 0, 2);

  it('pan keeps the grabbed point under the pointer', () => {
    const view = start();
    const before = project(view, point);
    panBy(view, 137, -82, depth(view, point), FOV, H);
    const after = project(view, point);
    expect(after.x - before.x).toBeCloseTo(137, 6);
    expect(after.y - before.y).toBeCloseTo(-82, 6);
  });

  it('turns only sideways for a sideways drag, wherever it starts, and the centre follows the pointer', () => {
    const view = { yaw: 0.3, pitch: -0.1 };
    turnBy(view, 200, 0, FOV, 800);
    expect(view.pitch).toBe(-0.1);
    expect(view.yaw).toBeGreaterThan(0.3); // the picture moves right with the hand
    turnBy(view, -200, 0, FOV, 800);
    expect(view.yaw).toBeCloseTo(0.3);
    turnBy(view, 0, 50, FOV, 800);
    expect(view.yaw).toBeCloseTo(0.3);
    expect(view.pitch).toBeGreaterThan(-0.1); // dragging down looks up
  });
});

describe('wallHidden', () => {
  const partition: WallPlan = { a: [-2, 0], b: [2, 0], out: null };
  const outer: WallPlan = { ...partition, out: [0, 1] };

  it('takes off only exterior walls that face the viewer', () => {
    expect(wallHidden(partition, new THREE.Vector3(0, 9, 5), false)).toBe(false);
    expect(wallHidden(outer, new THREE.Vector3(0, 9, 5), false)).toBe(true);
    expect(wallHidden(outer, new THREE.Vector3(0, 9, -5), false)).toBe(false);
  });
  it('has hysteresis at the edge', () => {
    const edge = new THREE.Vector3(0, 9, 0.2);
    expect(wallHidden(outer, edge, false)).toBe(false);
    expect(wallHidden(outer, edge, true)).toBe(true);
  });
});

describe('orbit', () => {
  const apartments = ['demo-furnished', '1900-broadway-studio-furnished'].map((name) => {
    const file = JSON.parse(readFileSync(new URL(`../public/apartments/${name}.json`, import.meta.url), 'utf8'));
    const apartment = Apartment.parse(file.apartment ?? file);
    const box = apartmentBounds(apartment);
    const bounds: Bounds = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, ceiling: 2.7, maxDistance: 45 };
    return { name, bounds, box };
  });
  const screen = { width: W, height: H, fov: FOV };

  /** 300 random drags, pans and zooms, each split into small steps like pointer events. */
  it.each(apartments)('keeps its promises over 300 random gestures in $name', ({ bounds, box }) => {
    let seed = 7;
    const random = (lo: number, hi: number) => lo + (hi - lo) * ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rig = createOrbit();
    rig.focus.set((box.min.x + box.max.x) / 2, FOCUS_HEIGHT, (box.min.z + box.max.z) / 2);
    adopt(rig, rig.focus.clone().add(new THREE.Vector3(6, 11, 12)), Math.atan2(6, 12), -0.69);
    const position = new THREE.Vector3(), last = new THREE.Vector3(), start = new THREE.Vector3();
    orbitCamera(rig, bounds, last);
    const copy = (o: Orbit) => ({ focus: o.focus.clone(), offset: o.offset.clone(), yaw: o.yaw, pitch: o.pitch });
    let reversed = 0;
    for (let n = 0; n < 300; n++) {
      const kind = (['turn', 'slide', 'zoom'] as const)[Math.floor(random(0, 3))]!;
      const x = random(0, W), y = random(0, H), dx = random(-300, 300), dy = random(-200, 200), amount = random(-0.5, 0.5);
      const steps = 20;
      const run = (sign: 1 | -1, i: number) => {
        if (kind === 'turn') turn(rig, bounds, (sign * dx) / steps, (sign * dy) / steps);
        else if (kind === 'slide') {
          const k = sign > 0 ? i : steps - i;
          slide(rig, bounds, screen, x + (dx * k) / steps, y + (dy * k) / steps, (sign * dx) / steps, (sign * dy) / steps);
        } else magnify(rig, bounds, screen, x, y, (sign * amount) / 5);
      };
      const before = copy(rig);
      orbitCamera(rig, bounds, start);
      let limited = false;
      for (let i = 0; i < (kind === 'zoom' ? 5 : steps); i++) {
        const distance = rig.offset.length(), focus = rig.focus.clone();
        run(1, i);
        const pitch = orbitCamera(rig, bounds, position);
        const d = rig.offset.length();
        // Never in the walls, never below the limits.
        expect(position.y).toBeGreaterThanOrEqual(floorAt(bounds, position.x, position.z) - 1e-6);
        expect(position.y).toBeGreaterThanOrEqual(0.6 - 1e-6);
        expect(d).toBeGreaterThanOrEqual(MIN_DISTANCE - 1e-6);
        expect(d).toBeLessThanOrEqual(bounds.maxDistance + 1e-6);
        expect(pitch).toBeGreaterThanOrEqual(PITCH_STEEP - 1e-9);
        expect(pitch).toBeLessThanOrEqual(PITCH_FLAT + 1e-9);
        // Movement in proportion to the input: under 2 % of the distance per pixel or per 1 % of zoom.
        const input = kind === 'zoom' ? Math.abs(amount / 5) * 100 : Math.hypot(dx, dy) / steps;
        expect(position.distanceTo(last) / (Math.max(distance, d) * input), `${kind} ${n} ${pitch.toFixed(2)} ${rig.pitch.toFixed(2)}`).toBeLessThanOrEqual(0.02);
        if (kind === 'turn') {
          expect(d).toBeCloseTo(distance, 9);
          expect(rig.focus.distanceTo(focus)).toBe(0);
        }
        last.copy(position);
        const inside = (v: number, lo: number, hi: number) => v > lo - 1 + 1e-6 && v < hi + 1 - 1e-6;
        limited ||= Math.abs(pitch - rig.pitch) > 1e-9 || pitch > PITCH_FLAT - 1e-6 || pitch < PITCH_STEEP + 1e-6
          || !inside(rig.focus.x, box.min.x, box.max.x) || !inside(rig.focus.z, box.min.z, box.max.z)
          || (kind === 'zoom' && Math.abs(d / distance - Math.exp(-amount / 5)) > 1e-6);
      }
      // The opposite input comes back, unless a limit was in the way.
      if (!limited && Math.abs(before.pitch - orbitPitch(before, bounds)) < 1e-9) {
        const after = copy(rig);
        for (let i = 0; i < (kind === 'zoom' ? 5 : steps); i++) run(-1, i);
        orbitCamera(rig, bounds, position);
        expect(position.distanceTo(start), kind).toBeLessThan(0.01);
        reversed++;
        Object.assign(rig, after);
        orbitCamera(rig, bounds, last);
      }
    }
    expect(reversed).toBeGreaterThan(80);
  });

  it('keeps the point under the pointer still while zooming', () => {
    const { bounds } = apartments[0]!;
    const rig = createOrbit();
    rig.focus.set(3, FOCUS_HEIGHT, 3);
    adopt(rig, new THREE.Vector3(8, 11, 13), 0.46, -0.8);
    const eye = new THREE.Vector3();
    const at = () => {
      const pitch = orbitCamera(rig, bounds, eye);
      return { position: eye.clone(), yaw: rig.yaw, pitch };
    };
    const view = at();
    const point = new THREE.Vector3(2, 0.3, 4);
    const pixel = project(view, point);
    magnify(rig, bounds, screen, pixel.x, pixel.y, 0.3);
    expect(project(at(), point).distanceTo(pixel)).toBeLessThan(1e-6);
  });
});

describe('walking the studio', () => {
  const file = JSON.parse(readFileSync(new URL('../public/apartments/1900-broadway-studio-furnished.json', import.meta.url), 'utf8'));
  const apartment = Apartment.parse(file.apartment ?? file);
  const ways = passages(apartment);
  const world: World = { walls: barriers(apartment, ways), boxes: obstacleBoxes(apartment, file.items ?? [], () => ({ mount: 'floor' })) };
  const grid = buildGrid(apartment, world);

  it('has no way out through the entry door', () => expect(ways.map((w) => w.openingId)).not.toContain('entry-door'));

  it('reaches every room from the front door', () => {
    const spots = { studio: [3, 2], kitchen: [3.3, 4.9], hall: [2.9, 8.6], closet: [0.65, 7.1], bath: [1, 9.1], laundry: [4, 8.1], mech: [4.1, 9.55] } as const;
    for (const [id, spot] of Object.entries(spots)) {
      const end = findPath(grid, apartment.viewpoints[0]!.position, [spot[0], spot[1]])!.at(-1)!;
      expect(roomAt(apartment, end[0], end[1])?.id, id).toBe(id);
    }
  });

  it('walks into the bathroom from five angles, aiming a little off', () => {
    const nudge = { x: 0, z: 0 };
    for (const [degrees, off] of [[-55, 0], [-30, 0.3], [0, 0.4], [30, -0.35], [55, 0]] as const) {
      const a = THREE.MathUtils.degToRad(degrees);
      const p = new THREE.Vector3(2.09 + 1.15 * Math.cos(a), 1.5, 9.03 + 1.15 * Math.sin(a));
      const heading = new THREE.Vector2(2.09 - p.x, 9.03 + off - p.z).normalize().multiplyScalar(1.4 / 60);
      let frames = 0;
      while (p.x > 1.6 && frames < 240) {
        doorAssist(ways, p.x, p.z, heading.x, heading.y, nudge);
        walkBy(p, heading.x + nudge.x, heading.y + nudge.z, world);
        frames++;
      }
      expect(frames, `${degrees}°`).toBeLessThan(150);
    }
  });

  it('slides round furniture and lets someone inside it walk out', () => {
    const box: World = { walls: [], boxes: [{ x: 0, z: 0, hw: 0.5, hd: 0.5, angle: 0 }] };
    const outside = new THREE.Vector3(-1.5, 1.5, 0.3);
    walkBy(outside, 3, 1.2, box);
    expect(outside.x).toBeGreaterThan(0.6);
    const trapped = new THREE.Vector3(0, 1.5, 0);
    walkBy(trapped, 2, 0, box);
    expect(trapped.x).toBeCloseTo(2);
  });
});
