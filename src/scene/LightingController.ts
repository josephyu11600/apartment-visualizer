import * as THREE from 'three';
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
import type { Apartment, Room } from '../apartment/schema';
import type { SkyState } from './sun';
import { setOutdoorScale } from './outdoorView';
import { BakeProxies } from './bakeProxy';
import { apertures, daylightThrough, LAMP_BOUNCE, LightEstimate, luminance, type Aperture, type ZoneLight } from './lightEstimate';
import { probeGain } from './shaderPatches';
import { sceneRefs, lightingVersion } from './refs';

/** WebGL guarantees only 16 texture units per shader, and every grid and shadow map takes one. */
const MAX_GRIDS = 3;
const PROBE_SPACING = 0.85;
const PASSES = 3;
const BLACK = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
BLACK.needsUpdate = true;
/** Milliseconds of each frame that go to baking: a little while the room is on screen, most of it before the first picture. */
const BAKE_MS = 5, FIRST_BAKE_MS = 20;
/** Baking waits until the light has stopped changing for this long; until then its effect is estimated. */
const QUIET_MS = 200;

export interface LampLight { x: number; z: number; light: THREE.Vector3 }

/** What a camera standing in a zone needs. Measured once per lighting change, never because the camera moved. */
interface Zone {
  box: Box;
  environment: THREE.WebGLRenderTarget | null;
  windows: Aperture[];
  estimate: LightEstimate;
  now: ZoneLight;
  /** The light its bounce was baked with, and the light it was metered with. */
  baked: ZoneLight;
  metered: ZoneLight;
  average: number;
  hue: THREE.Vector3;
  exposure: number;
  balance: THREE.Vector3;
}

const dark = (): ZoneLight => ({ day: new THREE.Vector3(), lamps: new THREE.Vector3() });
const copyLight = (to: ZoneLight, from: ZoneLight) => { to.day.copy(from.day); to.lamps.copy(from.lamps); };
const ratio = new THREE.Vector3();

interface RoomGrid { front: LightProbeGridWebGL; back: LightProbeGridWebGL; probes: number }

function roomBox(room: Room) {
  const xs = room.polygon.map((p) => p[0]), zs = room.polygon.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/**
 * Stops of exposure for a room `stops` darker than a sunny one, while it is `outside` stops darker than daylight outdoors.
 * By day a dim room is simply exposed properly, as any camera would. After sunset, eyes and cameras lag behind the dark by an
 * amount that grows smoothly and then levels off, so dusk dims step by step.
 */
export const adaptation = (stops: number, outside: number) => stops - 4.6 * (1 - Math.exp(-Math.max(0, Math.min(stops - 0.5, outside - 3)) / 7));

type Box = ReturnType<typeof roomBox>;
const areaOf = (b: Box) => (b.x1 - b.x0) * (b.z1 - b.z0);

function distanceToSegment(px: number, pz: number, [ax, az]: readonly [number, number], [bx, bz]: readonly [number, number]) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** Shrinks a zone from wall centrelines to the inner wall faces, so no probe or volume reaches into the next room. */
export function insetToFaces(zone: Box, apartment: Apartment): Box {
  const half = (axis: 0 | 1, at: number) => Math.max(0, ...apartment.walls
    .filter((w) => Math.abs(w.start[axis] - at) < 0.05 && Math.abs(w.end[axis] - at) < 0.05)
    .map((w) => (w.thickness ?? apartment.defaults.wallThickness) / 2));
  return { x0: zone.x0 + half(0, zone.x0), x1: zone.x1 - half(0, zone.x1), z0: zone.z0 + half(1, zone.z0), z1: zone.z1 - half(1, zone.z1) };
}

/** Open-plan neighbours share one grid, otherwise the light steps visibly where two grids meet. */
export function lightingZones(apartment: Apartment): Box[] {
  const rooms = apartment.rooms.filter((r) => !r.outdoor);
  const zone = rooms.map((_, i) => i);
  const edges = (room: Room) => room.polygon.map((p, i) => [p, room.polygon[(i + 1) % room.polygon.length]!] as const);
  rooms.forEach((a, i) => rooms.forEach((b, j) => {
    if (j <= i) return;
    let open = 0;
    for (const [p, q] of edges(a)) {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      for (let s = 0.1; s < length; s += 0.2) {
        const x = p[0] + (q[0] - p[0]) * s / length, z = p[1] + (q[1] - p[1]) * s / length;
        const shared = edges(b).some(([c, d]) => distanceToSegment(x, z, c, d) < 0.06);
        if (shared && !apartment.walls.some((w) => distanceToSegment(x, z, w.start, w.end) < 0.1)) open += 0.2;
      }
    }
    if (open > 0.7) { const from = zone[j], to = zone[i]!; zone.forEach((v, k) => { if (v === from) zone[k] = to; }); }
  }));
  const boxes = new Map<number, Box>();
  rooms.forEach((room, i) => {
    const b = roomBox(room), o = boxes.get(zone[i]!);
    boxes.set(zone[i]!, o ? { x0: Math.min(o.x0, b.x0), x1: Math.max(o.x1, b.x1), z0: Math.min(o.z0, b.z0), z1: Math.max(o.z1, b.z1) } : b);
  });
  return [...boxes.values()].sort((a, b) => areaOf(b) - areaOf(a));
}

/**
 * Bounced light for live mode. Each room gets a grid of irradiance probes, re-baked a few probes per frame
 * into a hidden copy that is swapped in when finished, so edits never flash. Reflections come from a cube
 * capture of the room the viewer is in, which also drives auto exposure.
 */
export class LightingController {
  private grids: RoomGrid[] = [];
  private job: { version: number; grid: number; pass: number; probe: number } | null = null;
  private bakedVersion = -1;
  private everBaked = false;
  private cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
  private cubeCamera = new THREE.CubeCamera(0.05, 400, this.cube);
  private pmrem: THREE.PMREMGenerator;
  private zones: Zone[] = [];
  private captureQueue: number[] = [];
  private captured = { baked: -1 };
  private current = { zone: 0, candidate: 0, since: 0 };
  private changedAt = 0;
  private shadowVersion = -1;
  private lampShadowVersion = -1;
  private versionAt = 0;
  private reflections = 1;
  private metering = false;
  private sinceMetered = 0;
  private disposed = false;
  private shown = false;
  private proxies = new BakeProxies();
  /** The view from the windows, drawn once per bake instead of once per probe. */
  private view = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: false });
  private viewCamera = new THREE.CubeCamera(1, 2000, this.view);
  /** Sees nothing, for when only the shadow maps should be drawn. */
  private nowhere = new THREE.PerspectiveCamera(1, 1, 0.1, 1);
  private probeTarget = new THREE.WebGLRenderTarget(1, 1);

  private blank: THREE.WebGLRenderTarget;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, apartment: Apartment) {
    this.renderer = renderer;
    this.nowhere.position.set(0, -10_000, 0);
    this.nowhere.updateMatrixWorld();
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    scene.add(this.proxies.group);
    // Having a reflection map at all is compiled into every shader, so start with a black one.
    this.blank = this.pmrem.fromScene(new THREE.Scene());
    scene.environment = this.blank.texture;
    scene.environmentIntensity = 0;
    const centre = apartment.walls.reduce((sum, w) => sum.add(new THREE.Vector3(w.start[0], 0, w.start[1])), new THREE.Vector3()).divideScalar(apartment.walls.length || 1);
    this.viewCamera.position.copy(centre).setY(1.5);
    const height = Math.max(...apartment.rooms.filter((r) => !r.outdoor).map((r) => r.ceilingHeight ?? apartment.defaults.ceilingHeight));
    const zones = lightingZones(apartment);
    this.zones = zones.map((box) => ({
      box, environment: null, windows: [], estimate: new LightEstimate(false), now: dark(), baked: dark(), metered: dark(),
      average: 0.05, hue: new THREE.Vector3(1, 1, 1), exposure: 1, balance: new THREE.Vector3(1, 1, 1),
    }));
    for (const window of apertures(apartment)) this.zones[this.zoneAt({ x: window.x - window.nx * 0.4, z: window.z - window.nz * 0.4 })]!.windows.push(window);
    for (const zone of this.zones) zone.estimate = new LightEstimate(zone.windows.length > 0, this.standsOpen(zone, apartment));
    zones.slice(0, MAX_GRIDS).forEach((zone, i) => {
      const box = insetToFaces(zone, apartment);
      const w = box.x1 - box.x0, d = box.z1 - box.z0;
      const make = () => {
        const grid = new LightProbeGridWebGL(w, height, d,
          Math.max(2, Math.round(w / PROBE_SPACING)), 3, Math.max(2, Math.round(d / PROBE_SPACING)));
        grid.position.set((box.x0 + box.x1) / 2, height / 2, (box.z0 + box.z1) / 2);
        // Smaller rooms win where bounding boxes overlap (L-shaped plans).
        grid.priority = i;
        grid.updateBoundingBox();
        // Allocate now: the number of grids with a texture is compiled into every shader.
        (grid as unknown as { _ensureTextures(): void })._ensureTextures();
        scene.add(grid);
        return grid;
      };
      const front = make(), back = make();
      back.visible = false;
      this.grids.push({ front, back, probes: front.resolution.x * front.resolution.y * front.resolution.z });
    });
  }

  /** Runs `fn` with the complete building in place, whatever the dollhouse view currently hides. */
  private withWholeScene(fn: () => void, options: { emitters: boolean; environment: number }) {
    const { scene } = this;
    const restore: Array<() => void> = [];
    const show = (o: THREE.Object3D, visible: boolean) => {
      if (o.visible === visible) return;
      const was = o.visible;
      o.visible = visible;
      restore.push(() => { o.visible = was; });
    };
    scene.traverse((o) => {
      if (o.userData.helper) show(o, false);
      else if (o.userData.kind || o.userData.itemId) show(o, true);
      else if (o.userData.emitter && !options.emitters) show(o, false);
      else if ((o as THREE.AmbientLight).isAmbientLight) show(o, false);
    });
    if (sceneRefs.exterior) show(sceneRefs.exterior, true);
    const { background, backgroundIntensity } = scene;
    const intensity = scene.environmentIntensity;
    scene.background = sceneRefs.sky;
    const outdoors = setOutdoorScale(scene, 1);
    scene.environmentIntensity = options.environment;
    // The effect composer turns this off globally; without it a capture keeps the previous one's depth.
    const autoClear = this.renderer.autoClear;
    // Bakes and captures want the light as baked, not as currently estimated.
    const gains = probeGain.map((g) => g.clone());
    for (const g of probeGain) g.set(1, 1, 1);
    this.renderer.autoClear = true;
    try { fn(); } finally {
      restore.forEach((r) => r());
      gains.forEach((g, i) => probeGain[i]!.copy(g));
      this.renderer.autoClear = autoClear;
      scene.background = background;
      setOutdoorScale(scene, outdoors);
      scene.backgroundIntensity = backgroundIntensity;
      scene.environmentIntensity = intensity;
    }
  }

  /** Whether light walks in from another zone, through a doorway without a closed door. */
  private standsOpen(zone: Zone, apartment: Apartment) {
    return apartment.walls.some((wall) => wall.openings.some((o) => {
      const open = o.type === 'opening' || (o.type === 'door' && (o.style === 'sliding' ? o.slideOpen > 0.2 : o.openAngle > 20));
      if (!open) return false;
      const dx = wall.end[0] - wall.start[0], dz = wall.end[1] - wall.start[1], length = Math.hypot(dx, dz) || 1;
      const t = (o.offset + o.width / 2) / length, x = wall.start[0] + dx * t, z = wall.start[1] + dz * t;
      const sides = [0.4, -0.4].map((s) => this.zones[this.zoneAt({ x: x - (dz / length) * s, z: z + (dx / length) * s })]);
      return sides[0] !== sides[1] && sides.includes(zone);
    }));
  }

  private zoneAt(point: { x: number; z: number }) {
    // Smaller zones come last and win where bounding boxes overlap.
    for (let i = this.zones.length - 1; i > 0; i--) {
      const { box } = this.zones[i]!;
      if (point.x >= box.x0 && point.x <= box.x1 && point.z >= box.z0 && point.z <= box.z1) return i;
    }
    return 0;
  }

  /** Everything outside the building, as seen from its middle. From up here a few metres make no difference. */
  private captureView() {
    this.withWholeScene(() => {
      const hidden = this.scene.children.filter((o) => o.visible && o !== sceneRefs.exterior && !(o as THREE.Light).isLight);
      for (const o of hidden) o.visible = false;
      try { this.viewCamera.update(this.renderer, this.scene); } finally {
        for (const o of hidden) o.visible = true;
      }
    }, { emitters: false, environment: 0 });
  }

  private capture(index: number) {
    const zone = this.zones[index]!, { box } = zone;
    this.cubeCamera.position.set((box.x0 + box.x1) / 2, 1.35, (box.z0 + box.z1) / 2);
    // Lamps already give highlights as lights; capturing their bulbs too would reflect them twice.
    this.withWholeScene(() => this.cubeCamera.update(this.renderer, this.scene), { emitters: false, environment: 0 });
    const previous = zone.environment;
    zone.environment = this.pmrem.fromCubemap(this.cube.texture);
    if (this.current.zone === index) this.scene.environment = zone.environment.texture;
    previous?.dispose();
    void this.meter(zone);
  }

  /** Log-average metering of the captured room, like a camera's centre-weighted average. */
  private async meter(zone: Zone) {
    this.metering = true;
    try {
      const size = this.cube.width;
      const buffer = new Uint16Array(size * size * 4);
      let sum = 0, weight = 0;
      const colour = [0, 0, 0];
      // Walls and ceiling only: a wooden floor would be mistaken for a colour cast.
      for (const face of [0, 1, 4, 5, 2]) {
        await this.renderer.readRenderTargetPixelsAsync(this.cube, 0, 0, size, size, buffer, face);
        if (this.disposed) return;
        for (let i = 0; i < buffer.length; i += 4 * 7) {
          const r = THREE.DataUtils.fromHalfFloat(buffer[i]!), g = THREE.DataUtils.fromHalfFloat(buffer[i + 1]!), b = THREE.DataUtils.fromHalfFloat(buffer[i + 2]!);
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sum += Math.log2(Math.max(l, 1e-6));
          // Weigh every pixel's hue equally, so one bright window doesn't decide the colour.
          if (l > 1e-6) { colour[0]! += r / l; colour[1]! += g / l; colour[2]! += b / l; }
          weight++;
        }
      }
      const average = 2 ** (sum / weight);
      copyLight(zone.metered, zone.baked);
      zone.average = Math.max(average, 1e-6);
      zone.estimate.learn(zone.metered, average);
      this.sinceMetered = 0;
      if (zone === this.zones[0]) this.changedAt = performance.now();
      zone.hue.set(colour[0]! / weight, colour[1]! / weight, colour[2]! / weight);
    } finally { this.metering = false; }
  }

  /** Exposure and white balance for the light of this moment. */
  private expose(zone: Zone) {
    zone.estimate.ratio(zone.now, zone.metered, ratio);
    // The room's measured colour, relit.
    ratio.multiply(zone.hue);
    const tint = luminance(ratio);
    const average = zone.average * zone.estimate.change(zone.now, zone.metered);
    // Partial adaptation: evenings should still read as darker than noon.
    const sky = this.scene.userData.sky as SkyState | undefined;
    const outdoors = sky ? sky.lightIntensity * Math.max(0, sky.lightDirection.y) + sky.skyIlluminance : 60;
    // Lamp-lit evenings are metered a little brighter than daylight, which is mostly window.
    const target = THREE.MathUtils.lerp(0.18, 0.27, sky?.night ?? 0) / Math.max(average, 1e-5);
    zone.exposure = 0.25 * 2 ** adaptation(Math.log2(target / 0.25), Math.log2(60 / Math.max(outdoors, 1e-6)));
    // Photographers leave some warmth in lamp light, so correct only part of the cast.
    const mean = ratio.toArray().map((c) => c / tint);
    const gain = mean.map((c) => THREE.MathUtils.clamp(1 / Math.max(c, 0.05), 0.4, 4) ** 0.55) as [number, number, number];
    const level = 0.2126 * gain[0] * mean[0]! + 0.7152 * gain[1] * mean[1]! + 0.0722 * gain[2] * mean[2]!;
    zone.balance.set(...gain).divideScalar(level);
  }

  /** Works out what each zone receives now, from the sky and lamps alone. */
  private sumLight() {
    const sky = this.scene.userData.sky as SkyState | undefined;
    for (const zone of this.zones) {
      // Windowless rooms borrow what the main one gets.
      if (sky) daylightThrough(zone.windows.length ? zone.windows : this.zones[0]!.windows, sky, zone.now.day);
      zone.now.lamps.set(0, 0, 0);
    }
    for (const lamp of (this.scene.userData.lamps as LampLight[] | undefined) ?? []) this.zones[this.zoneAt(lamp)]!.now.lamps.add(lamp.light);
  }

  update(delta: number, viewer: THREE.Vector3 | null, options: { busy: boolean; compensation: number }) {
    if (sceneRefs.building > 0 && !this.everBaked) return;
    const { renderer } = this;
    const now = performance.now();
    const version = lightingVersion.value;

    if (this.shadowVersion !== version) {
      this.shadowVersion = version;
      this.changedAt = this.versionAt = now;
      this.sumLight();
      if (this.everBaked) this.job = null;
      // The sun moving does not change what the lamps light up.
      const indoors = this.lampShadowVersion !== lightingVersion.indoors;
      this.lampShadowVersion = lightingVersion.indoors;
      this.scene.traverse((o) => {
        const light = o as THREE.PointLight;
        if (light.isLight && light.castShadow && (indoors || (o as unknown as THREE.DirectionalLight).isDirectionalLight)) light.shadow.needsUpdate = true;
      });
      const target = renderer.getRenderTarget();
      this.withWholeScene(() => {
        renderer.shadowMap.needsUpdate = true;
        renderer.setRenderTarget(this.probeTarget);
        renderer.render(this.scene, this.nowhere);
      }, { emitters: false, environment: 0 });
      renderer.setRenderTarget(target);
    }

    const quiet = now - this.versionAt > QUIET_MS;
    if (!options.busy && (quiet || !this.everBaked)) {
      if (!this.job && this.bakedVersion !== version) {
        this.job = { version, grid: 0, pass: 0, probe: 0 };
        this.proxies.refresh();
        this.captureView();
      } else if (this.job) this.bakeStep(this.everBaked ? BAKE_MS : FIRST_BAKE_MS);
    }

    if (this.everBaked && !this.metering) {
      if (this.captured.baked !== this.bakedVersion) {
        this.captured = { baked: this.bakedVersion };
        this.captureQueue = this.zones.map((_, i) => i);
      }
      if (this.captureQueue.length && !options.busy && quiet) this.capture(this.captureQueue.shift()!);
    }

    // Only settle into another zone after staying in it, so brushing past a doorway changes nothing.
    const zone = viewer ? this.zoneAt(viewer) : 0, { current } = this;
    if (zone !== current.candidate) { current.candidate = zone; current.since = now; }
    if (current.candidate !== current.zone && now - current.since > 350) current.zone = current.candidate;
    const environment = this.zones[current.zone]!.environment?.texture ?? null;
    if (environment && this.scene.environment !== environment) {
      // Reflections fade out, swap, and fade in.
      this.reflections = Math.max(0, this.reflections - delta * 6);
      if (this.reflections === 0 || this.scene.environment === this.blank.texture) this.scene.environment = environment;
    } else this.reflections = Math.min(1, this.reflections + delta * 6);

    if (this.everBaked) this.zones.forEach((z, i) => {
      if (probeGain[i]) z.estimate.ratio(z.now, z.baked, probeGain[i]!, LAMP_BOUNCE);
      this.expose(z);
    });
    const lit = this.zones[current.zone]!;
    this.scene.environmentIntensity = this.reflections * lit.estimate.change(lit.now, lit.metered, LAMP_BOUNCE);

    this.sinceMetered += delta;
    // One exposure for the whole apartment. Windowless rooms may brighten a little, gently, like eyes adjusting.
    const main = this.zones[0]!, here = this.zones[current.zone]!;
    const local = THREE.MathUtils.clamp(Math.log2(here.exposure / main.exposure), -0.5, 2);
    const goal = Math.log2(main.exposure) + local + options.compensation;
    const rate = !quiet ? 14 : now - this.changedAt < 1500 || !this.everBaked ? 6 : 1.1;
    // The first picture appears at the right brightness instead of drifting there in view.
    const blend = this.ready ? (this.shown ? 1 - Math.exp(-delta * rate) : 1) : 0;
    this.shown ||= this.ready;
    // Adapt in stops so brightening and darkening feel equally fast.
    sceneRefs.exposure = 2 ** THREE.MathUtils.lerp(Math.log2(sceneRefs.exposure), goal, blend);
    sceneRefs.whiteBalance.lerp(here.balance, blend);
    renderer.toneMappingExposure = sceneRefs.exposure;
  }

  /**
   * All zones advance one bounce at a time and are swapped in together. Baking them one after another would let light
   * from a neighbour's previous state (yesterday's noon, say) into this one.
   */
  private bakeStep(milliseconds: number) {
    const job = this.job!, until = performance.now() + milliseconds;
    this.withWholeScene(() => this.proxies.swap(() => {
      if (sceneRefs.exterior) sceneRefs.exterior.visible = false;
      this.scene.background = this.view.texture;
      this.scene.backgroundIntensity = 1;
      do {
        const entry = this.grids[job.grid]!;
        const count = Math.min(4, entry.probes - job.probe);
        // One of each pair stays visible: the visible count is compiled into the shaders.
        const stale = job.pass === 0 ? this.grids.slice(job.grid + 1).map((g) => [g.back, g.back.texture] as const) : [];
        for (const g of this.grids) { g.front.visible = false; g.back.visible = true; }
        for (const [grid] of stale) grid.texture = BLACK;
        try {
          entry.back.bake(this.renderer, this.scene, { cubemapSize: 16, near: 0.03, far: 300, start: job.probe, count, pass: job.pass });
        } finally {
          for (const [grid, texture] of stale) grid.texture = texture;
          for (const g of this.grids) { g.front.visible = true; g.back.visible = false; }
        }
        job.probe += count;
        if (job.probe < entry.probes) continue;
        job.probe = 0;
        if (++job.grid < this.grids.length) continue;
        job.grid = 0;
        job.pass++;
      } while (job.pass < PASSES && performance.now() < until);
    }), { emitters: false, environment: 0 });
    if (job.pass < PASSES) return;
    for (const g of this.grids) {
      [g.front, g.back] = [g.back, g.front];
      g.front.visible = true;
      g.back.visible = false;
    }
    this.bakedVersion = job.version;
    for (const zone of this.zones) copyLight(zone.baked, zone.now);
    this.everBaked = true;
    this.job = null;
  }

  /** False until the first bounced light is in; the scene gets plain fill light meanwhile, so it is never black. */
  get ready() { return this.everBaked && this.sinceMetered > 0 && this.zones[0]!.environment !== null; }

  /** True once light, reflections and exposure have all caught up with the scene. */
  get settled() {
    return !this.job && !this.metering && !this.captureQueue.length && this.bakedVersion === lightingVersion.value
      && this.captured.baked === this.bakedVersion && this.sinceMetered > 1.2;
  }

  /** How far the first bake has come, 0 to 1. */
  get progress() {
    if (this.everBaked) return 1;
    if (!this.job) return 0;
    const total = this.grids.reduce((sum, g) => sum + g.probes, 0);
    const done = this.grids.slice(0, this.job.grid).reduce((sum, g) => sum + g.probes, 0) + this.job.probe;
    return (this.job.pass + done / total) / PASSES;
  }

  dispose() {
    this.disposed = true;
    for (const { front, back } of this.grids) { this.scene.remove(front, back); front.dispose(); back.dispose(); }
    for (const zone of this.zones) zone.environment?.dispose();
    this.scene.environment = null;
    this.proxies.dispose();
    this.view.dispose();
    this.blank.dispose();
    this.cube.dispose();
    this.pmrem.dispose();
    this.probeTarget.dispose();
  }
}
