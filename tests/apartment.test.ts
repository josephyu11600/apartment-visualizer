import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildFixture } from '../src/apartment/fixtures.ts';
import { apartmentBounds, buildCeilings, buildFloors, buildWalls, polygonArea, resolveWall, roomAt } from '../src/apartment/geometry.ts';
import { Apartment, Fixture } from '../src/apartment/schema.ts';
import type { ApartmentInput } from '../src/apartment/schema.ts';
import { parseApartment } from '../src/apartment/validate.ts';
import type { MaterialLibrary } from '../src/materials/types.ts';

const library: MaterialLibrary = {
  floor: () => new THREE.MeshPhysicalMaterial(),
  surface: () => new THREE.MeshPhysicalMaterial(),
};

/** 4 × 3 m box of 0.2 m walls (centrelines), one door and one window. */
const input = (): ApartmentInput => ({
  format: 'apartment-visualizer',
  version: 1,
  name: 'test',
  defaults: { wallThickness: 0.2, ceilingHeight: 2.5 },
  walls: [
    { id: 'n', start: [0, 0], end: [4, 0], exterior: true, openings: [{ id: 'd', type: 'door', offset: 1, width: 0.9, height: 2.1 }] },
    { id: 'e', start: [4, 0], end: [4, 3], exterior: true },
    { id: 's', start: [4, 3], end: [0, 3], exterior: true, openings: [{ id: 'w', type: 'window', offset: 1, width: 1.5, height: 1.2, sill: 0.9 }] },
    { id: 'w', start: [0, 3], end: [0, 0], exterior: true },
  ],
  rooms: [{ id: 'r', name: 'Room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
});
const apartment = () => Apartment.parse(input());

function cast(object: THREE.Object3D, from: [number, number, number], dir: [number, number, number]) {
  object.updateMatrixWorld(true);
  return new THREE.Raycaster(new THREE.Vector3(...from), new THREE.Vector3(...dir).normalize()).intersectObject(object, true);
}
const boundsOf = (o: THREE.Object3D) => {
  o.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(o, true);
};

describe('validator', () => {
  const errorsOf = (change: (a: ApartmentInput) => void) => {
    const a = input();
    change(a);
    return parseApartment(a).errors.join('\n');
  };

  it('accepts a good file and the demo', () => {
    expect(parseApartment(input())).toMatchObject({ errors: [], warnings: [] });
    const demo = JSON.parse(readFileSync(new URL('../public/apartments/demo.json', import.meta.url), 'utf8')) as unknown;
    expect(parseApartment(demo).errors).toEqual([]);
  });

  it('reports readable schema paths', () => {
    expect(errorsOf((a) => (a.walls[0]!.openings![0]!.width = -1))).toContain('walls[0].openings[0].width');
  });

  it('finds semantic errors', () => {
    expect(errorsOf((a) => (a.walls[0]!.openings![0]!.offset = 3.5))).toContain('outside wall');
    expect(errorsOf((a) => (a.walls[0]!.openings![0]!.height = 3))).toContain('taller than wall');
    expect(errorsOf((a) => a.walls[0]!.openings!.push({ id: 'o2', type: 'opening', offset: 1.5, width: 1, height: 2 }))).toContain('overlap');
    expect(errorsOf((a) => (a.walls[1]!.end = [4, 0]))).toContain('zero length');
    expect(errorsOf((a) => (a.walls[1]!.id = 'n'))).toContain('duplicate wall id');
    expect(errorsOf((a) => (a.rooms[0]!.polygon = [[0, 0], [4, 3], [4, 0], [0, 3]]))).toContain('intersects itself');
  });

  it('warns about suspicious data', () => {
    const a = input();
    a.defaults!.ceilingHeight = 6;
    a.source = { statedArea: 20 };
    a.walls[0]!.openings![0]!.width = 1.4;
    a.walls.push({ id: 'stub', start: [2, 0.05], end: [2, 1] });
    a.fixtures = [{ id: 'f', type: 'box', position: [9, 9], size: [1, 1, 1] }];
    a.scaleChecks = [{ label: 'width', from: [0, 0], to: [4, 0], expected: 5 }];
    const text = parseApartment(a).warnings.join('\n');
    for (const part of ['ceiling height', 'differs from stated', 'wide', 'short of touching', 'outside every room', '-20.0% off']) expect(text).toContain(part);
  });
});

describe('walls', () => {
  const walls = () => buildWalls(apartment(), library);
  const wall = (id: string) => walls().children.find((c) => c.userData.wallId === id)!;

  it('has exact dimensions and editor data', () => {
    const east = wall('e');
    const size = boundsOf(east).getSize(new THREE.Vector3());
    expect(size.y).toBeCloseTo(2.501, 2);
    expect(size.z).toBeCloseTo(3.2, 3);
    expect(east.userData.normalLeft).toEqual([1, 0]);
    expect(east.userData.midpoint).toEqual([4, 1.5]);
    expect(resolveWall(apartment().walls[0]!, apartment()).length).toBe(4);
    expect(apartmentBounds(apartment()).getSize(new THREE.Vector3()).toArray()).toEqual([4.2, 2.5, 3.2].map((v) => expect.closeTo(v, 6)));
  });

  it('has the right clear width between inner faces', () => {
    const g = walls();
    const east = cast(g, [2, 1.5, 1.5], [1, 0, 0])[0]!;
    const west = cast(g, [2, 1.5, 1.5], [-1, 0, 0])[0]!;
    expect(east.distance + west.distance).toBeCloseTo(3.8, 5);
  });

  it('cuts openings right through, leaving solid wall beside them', () => {
    const g = walls();
    expect(cast(g.children[0]!, [1.45, 1.5, 1], [0, 0, -1]).filter((h) => h.object.parent?.name !== 'door-leaf')).toHaveLength(0);
    expect(cast(g, [0.6, 1.5, 1], [0, 0, -1])[0]!.distance).toBeCloseTo(0.9, 5);
    const through = cast(g, [1.9, 1.5, 1], [0, 0, 1]);
    expect(through.every((h) => h.object.userData.glass)).toBe(true);
    expect(cast(g, [1.9, 0.5, 1], [0, 0, 1])[0]!.distance).toBeCloseTo(1.9, 5);
  });

  it('closes the outside corners', () => {
    const g = walls();
    for (const [x, z] of [[0, 0], [4, 0], [4, 3], [0, 3]] as const) {
      const sx = x === 0 ? -1 : 1;
      const sz = z === 0 ? -1 : 1;
      for (const o of [-0.09, -0.001, 0.001, 0.09]) {
        // From above into the corner square, and diagonally from outside.
        expect(cast(g, [x + o, 4, z + o], [0, -1, 0])[0]!.point.y).toBeCloseTo(2.5, 5);
        expect(cast(g, [x + sx + o, 1.2, z + sz], [-sx, 0, -sz]).length).toBeGreaterThan(0);
      }
    }
  });

  it('closes T junctions without overlapping the host', () => {
    const a = input();
    a.walls.push({ id: 't', start: [2, 0], end: [2, 3] });
    const g = buildWalls(Apartment.parse(a), library);
    const stem = boundsOf(g.children.find((c) => c.userData.wallId === 't')!);
    expect(stem.min.z).toBeCloseTo(0.1, 5);
    expect(stem.max.z).toBeCloseTo(2.9, 5);
  });

  it('hangs the door on the chosen jamb and swings it to the chosen side', () => {
    for (const hinge of ['start', 'end'] as const) {
      for (const swing of ['left', 'right'] as const) {
        const a = input();
        Object.assign(a.walls[0]!.openings![0]!, { hinge, swing, openAngle: 90 });
        const g = buildWalls(Apartment.parse(a), library);
        const box = boundsOf(g.getObjectByName('door-leaf')!);
        const centre = box.getCenter(new THREE.Vector3());
        // Wall runs +x, so its left is -z.
        expect(Math.sign(centre.z)).toBe(swing === 'left' ? -1 : 1);
        expect(Math.abs(centre.x - (hinge === 'start' ? 1 : 1.9))).toBeLessThan(0.1);
        expect(swing === 'left' ? box.min.z : box.max.z).toBeCloseTo((swing === 'left' ? -1 : 1) * 0.992, 1);
      }
    }
  });

  it('keeps UVs in metres, continuous across rooms', () => {
    const floor = buildFloors(apartment(), library).children[0] as THREE.Mesh;
    const pos = floor.geometry.getAttribute('position');
    const uv = floor.geometry.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      if (floor.geometry.getAttribute('normal').getY(i) !== 1) continue;
      expect(uv.getX(i)).toBeCloseTo(pos.getX(i), 6);
      expect(uv.getY(i)).toBeCloseTo(-pos.getZ(i), 6);
    }
    expect(boundsOf(floor).max.y).toBe(0);
    const hit = cast(walls(), [2, 1.5, 1.5], [1, 0, 0])[0]!;
    expect(hit.uv!.y).toBeCloseTo(1.5, 5);
    expect(Math.abs(hit.uv!.x)).toBeCloseTo(1.5, 5);
  });

  it('builds ceilings and room queries', () => {
    const box = boundsOf(buildCeilings(apartment(), library));
    expect(box.min.y).toBeCloseTo(2.5, 6);
    expect(box.max.y).toBeCloseTo(2.7, 6);
    expect(roomAt(apartment(), 1, 1)?.id).toBe('r');
    expect(polygonArea(apartment().rooms[0]!.polygon)).toBe(12);
  });
});

describe('fixtures', () => {
  const sizes: Record<string, [number, number, number]> = {
    'base-cabinet': [2.3, 0.9, 0.62], 'wall-cabinet': [1.2, 0.75, 0.36], 'tall-cabinet': [0.6, 2.2, 0.6], island: [1.8, 0.9, 0.9],
    fridge: [0.7, 1.9, 0.7], oven: [0.6, 0.6, 0.56], cooktop: [0.58, 0.02, 0.51], sink: [0.6, 0.2, 0.45], dishwasher: [0.6, 0.85, 0.6],
    toilet: [0.38, 0.78, 0.67], vanity: [0.9, 0.85, 0.5], bathtub: [1.7, 0.56, 0.76], shower: [0.9, 2.1, 0.9], washer: [0.6, 0.85, 0.6],
    closet: [1.7, 2.3, 0.6], radiator: [1, 0.6, 0.1], box: [0.5, 0.4, 0.3],
    range: [0.76, 0.92, 0.66], microwave: [0.76, 0.43, 0.4], 'stacked-laundry': [0.6, 1.9, 0.65], 'lit-mirror': [0.9, 0.9, 0.04],
    'medicine-cabinet': [0.4, 0.65, 0.1], 'roller-shade': [1.2, 0.3, 0.09], 'air-grille': [0.4, 0.2, 0.015], 'light-strip': [1.5, 0.012, 0.03],
    'wire-shelf': [1.5, 0.3, 0.32], 'curtain-rod': [1.5, 0.06, 0.18],
  };

  it.each(Fixture.shape.type.options)('%s fills exactly its size', (type) => {
    const size = sizes[type]!;
    const group = buildFixture(Fixture.parse({ id: type, type, position: [0, 0], size }), library);
    const box = boundsOf(group);
    const want = [-size[0] / 2, 0, -size[2] / 2, size[0] / 2, size[1], size[2] / 2];
    [...box.min.toArray(), ...box.max.toArray()].forEach((v, i) => expect(Math.abs(v - want[i]!), `${type} side ${i}: ${v}`).toBeLessThan(0.005));
    expect(group.userData).toEqual({ kind: 'fixture', fixtureId: type });
  });

  it('rotates clockwise on the plan', () => {
    const group = buildFixture(Fixture.parse({ id: 'f', type: 'box', position: [1, 2], size: [1, 1, 0.5], rotation: 90, elevation: 0.3 }), library);
    const front = new THREE.Vector3(0, 0, 1).applyEuler(group.rotation);
    expect(front.x).toBeCloseTo(-1, 6); // clockwise from "down" is "left"
    expect(boundsOf(group).min.toArray()).toEqual([0.75, 0.3, 1.5].map((v) => expect.closeTo(v, 3)));
  });
});

describe('soffits', () => {
  const stepped = () => {
    const a = input();
    a.rooms = [
      { id: 'hi', name: 'Living', polygon: [[0, 0], [2, 0], [2, 3], [0, 3]], ceilingHeight: 2.8 },
      { id: 'lo', name: 'Kitchen', polygon: [[2, 0], [4, 0], [4, 3], [2, 3]], ceilingHeight: 2.4 },
    ];
    return Apartment.parse(a);
  };

  it('closes the step between neighbouring ceilings with a vertical face', () => {
    const g = buildCeilings(stepped(), library);
    for (const y of [2.401, 2.6, 2.799]) {
      for (const z of [0.001, 1.5, 2.999]) {
        const hit = cast(g, [1, y, z], [1, 0, 0])[0]!;
        expect(hit.point.x, `y ${y} z ${z}`).toBeCloseTo(2, 5);
        expect(hit.face!.normal.x).toBeCloseTo(-1, 6);
      }
    }
    // nothing hangs below either ceiling, and there is no slit to the sky anywhere
    for (const x of [0.001, 1.999, 2.001, 3.999]) expect(cast(g, [x, 1, 1.5], [0, 1, 0])[0]!.point.y).toBeCloseTo(x < 2 ? 2.8 : 2.4, 5);
  });

  it('runs walls up to the highest adjoining ceiling', () => {
    const a = stepped();
    expect(resolveWall(a.walls[0]!, a).height).toBe(2.8);
    expect(resolveWall(a.walls[1]!, a).height).toBe(2.4);
  });
});

describe('openings', () => {
  const withDoor = (extra: Record<string, unknown>) => {
    const a = input();
    Object.assign(a.walls[0]!.openings![0]!, { offset: 1, width: 1.6, ...extra });
    return a;
  };
  const walls = (extra: Record<string, unknown>) => buildWalls(Apartment.parse(withDoor(extra)), library);
  const through = (g: THREE.Group, x: number) => cast(g, [x, 1.5, 1], [0, 0, -1]).length === 0;

  it('lets you look past a slid sliding door, towards the side opposite the stack', () => {
    for (const hinge of ['start', 'end'] as const) {
      const closed = walls({ style: 'sliding', panes: 2, hinge });
      expect([1.1, 1.8, 2.5].map((x) => through(closed, x))).toEqual([false, false, false]);
      const open = walls({ style: 'sliding', panes: 2, hinge, slideOpen: 1 });
      expect(through(open, 1.2)).toBe(hinge === 'end');
      expect(through(open, 2.4)).toBe(hinge === 'start');
    }
  });

  it.each(['panel', 'flat', 'louver', 'sliding'])('%s door is solid and safe to path trace', (style) => {
    const g = walls({ style, width: 0.9 });
    expect(through(g, 1.45)).toBe(false);
    let triangles = 0;
    g.getObjectByName('d')!.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const normal = mesh.geometry.getAttribute('normal');
      for (let i = 0; i < normal.count; i++) expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 4);
      for (const v of mesh.geometry.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
      triangles += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
    });
    expect(triangles).toBeLessThan(20000);
  });

  it('points the panel mouldings outwards on both faces', () => {
    const g = walls({ width: 0.9 });
    for (const side of [1, -1]) {
      for (const x of [1.12, 1.135, 1.16, 1.45]) {
        const hit = cast(g.getObjectByName('door-leaf')!, [x, 1.6, side], [0, 0, -side])[0]!;
        const n = hit.face!.normal.clone().transformDirection(hit.object.matrixWorld);
        expect(n.z * side, `x ${x} side ${side}`).toBeGreaterThan(0.5);
        expect(Math.abs(hit.point.z + 0.08)).toBeLessThan(0.0205);
      }
    }
  });

  it('divides a window into the stated panes and bars', () => {
    const a = input();
    Object.assign(a.walls[2]!.openings![0]!, { paneWidths: [2, 1], paneSplits: [[], [0.3]], frameColor: '#222222' });
    const g = buildWalls(Apartment.parse(a), library);
    let glass = 0;
    g.getObjectByName('w')!.traverse((o) => { if (o.userData.glass) glass++; });
    expect(glass).toBe(3);
  });

  it('accepts closet widths and flags fields that do nothing', () => {
    expect(parseApartment(withDoor({ style: 'sliding', width: 2.4, slideOpen: 0.5 })).warnings).toEqual([]);
    expect(parseApartment(withDoor({ style: 'louver', width: 0.45 })).warnings).toEqual([]);
    expect(parseApartment(withDoor({ width: 0.9, slideOpen: 0.5 })).warnings.join()).toContain('slideOpen');
  });

  it('measures area to the inner wall faces, however the polygon is drawn', () => {
    const a = input();
    a.source = { statedArea: 3.8 * 2.8 };
    expect(parseApartment(a).warnings).toEqual([]);
    a.rooms[0]!.polygon = [[0.1, 0.1], [3.9, 0.1], [3.9, 2.9], [0.1, 2.9]];
    expect(parseApartment(a).warnings.filter((w) => w.includes('stated'))).toEqual([]);
  });
});

describe('appliances', () => {
  const build = (type: Fixture['type'], size: [number, number, number], extra: Record<string, unknown> = {}) =>
    buildFixture(Fixture.parse({ id: 'f', type, position: [0, 0], size, ...extra }), library);
  const front = (g: THREE.Group, x: number, y: number) => cast(g, [x, y, 2], [0, 0, -1])[0]!.point.z;

  it('gives a wide fridge french doors over a freezer drawer', () => {
    const g = build('fridge', [0.9, 1.8, 0.76]);
    expect(front(g, 0, 1.2)).toBeLessThan(front(g, 0.2, 1.2) - 0.001); // gap between the two doors
    expect(front(g, 0.045, 1.2)).toBeCloseTo(0.38, 3); // handle beside the gap
  });

  it('stacks two round doors in the laundry unit', () => {
    const g = build('stacked-laundry', [0.6, 1.9, 0.65]);
    for (const y of [0.42, 1.37]) expect(front(g, 0, y)).toBeCloseTo(0.325, 2);
  });

  it.each(['base-cabinet', 'wall-cabinet', 'tall-cabinet', 'island'] as const)('%s keeps its size with every handle style', (type) => {
    for (const handles of ['bar', 'channel', 'none']) {
      const size = boundsOf(build(type, [1.2, 0.9, 0.6], { handles, gloss: true })).getSize(new THREE.Vector3());
      expect(size.z).toBeCloseTo(0.6, 3);
    }
  });

  it('builds a short bathtub as an alcove tub with an apron', () => {
    const g = build('bathtub', [1.5, 0.5, 0.76]);
    expect(front(g, 0.7, 0.2)).toBeCloseTo(0.38, 5);
    expect(boundsOf(g).getSize(new THREE.Vector3()).toArray()).toEqual([1.5, 0.5, 0.76].map((v) => expect.closeTo(v, 3)));
    expect(cast(g, [0, 1, 0], [0, -1, 0])[0]!.point.y).toBeLessThan(0.15);
  });

  it('lets the light probes see emissive fittings', () => {
    for (const type of ['lit-mirror', 'light-strip'] as const) {
      const lit = build(type, [0.9, type === 'lit-mirror' ? 0.9 : 0.012, 0.035]).children.filter(
        (o) => ((o as THREE.Mesh).material as THREE.MeshPhysicalMaterial).emissive.getHex() !== 0,
      ) as THREE.Mesh[];
      expect(lit.length).toBeGreaterThan(0);
      for (const mesh of lit) expect([mesh.castShadow, mesh.userData.emitter]).toEqual([false, undefined]);
    }
  });
});
