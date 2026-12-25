/**
 * How much light a room gets, estimated without rendering. While the time of day is being dragged, the baked bounce light and
 * the metered exposure belong to an earlier moment; scaling both by this estimate keeps the picture right until the next bake.
 */
import * as THREE from 'three';
import { roomAt } from '../apartment/geometry';
import type { Apartment } from '../apartment/schema';
import type { SkyState } from './sun';

/** A window or glass door to the outside; x, z is a point on it and the normal points out. */
export interface Aperture { x: number; z: number; nx: number; nz: number; area: number }

/** Light entering one zone, linear RGB: through its windows, and from its lamps (kilolumens). */
export interface ZoneLight { day: THREE.Vector3; lamps: THREE.Vector3 }

export const luminance = (v: THREE.Vector3) => 0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z;

export function apertures(apartment: Apartment): Aperture[] {
  return apartment.walls.flatMap((wall) => {
    const dx = wall.end[0] - wall.start[0], dz = wall.end[1] - wall.start[1];
    const length = Math.hypot(dx, dz) || 1;
    const step = (wall.thickness ?? apartment.defaults.wallThickness) / 2 + 0.15;
    return wall.openings.filter((o) => o.type === 'window' || o.type === 'glass-door').flatMap((o) => {
      const t = (o.offset + o.width / 2) / length;
      const x = wall.start[0] + dx * t, z = wall.start[1] + dz * t;
      const indoors = (side: number) => {
        const room = roomAt(apartment, x - (dz / length) * step * side, z + (dx / length) * step * side);
        return !!room && !room.outdoor;
      };
      const a = indoors(1), b = indoors(-1);
      if (a === b) return [];
      const out = a ? -1 : 1;
      return [{ x, z, nx: -(dz / length) * out, nz: (dx / length) * out, area: o.width * o.height }];
    });
  });
}

const rgb = [0, 0, 0];

/** Sky and direct sun reaching the windows. */
export function daylightThrough(windows: Aperture[], sky: SkyState, out = new THREE.Vector3()) {
  out.set(0, 0, 0);
  for (const { nx, nz, area } of windows) {
    // The sky a window sees, sampled low and halfway up.
    for (const [up, along] of [[0.17, 0.985], [0.57, 0.82]] as const) {
      sky.radiance(nx * along, up, nz * along, rgb);
      const weight = (area * Math.PI) / 4;
      out.x += rgb[0]! * weight; out.y += rgb[1]! * weight; out.z += rgb[2]! * weight;
    }
    // A sun patch covers little of the room, and less the steeper it falls in.
    const facing = Math.max(0, sky.lightDirection.x * nx + sky.lightDirection.z * nz);
    const beam = area * sky.lightIntensity * 0.5 * facing ** 3;
    out.x += sky.lightColor.r * beam; out.y += sky.lightColor.g * beam; out.z += sky.lightColor.b * beam;
  }
  return out;
}

const FLOOR = 1e-7;
/** Lamps light much of a room directly, which is always up to date; only this part of their light is baked bounce. */
export const LAMP_BOUNCE = 0.5;

export class LightEstimate {
  /** Average brightness of the room per unit of daylight and of lamp light. Typical values, refined by every measurement. */
  day: number;
  lamps = 0.0005;
  /** Brightness that depends on neither, such as a lit mirror or lamps next door. */
  private base = 0;
  private last: { day: number; lamps: number; average: number } | null = null;
  private windowed: boolean;
  private open: boolean;

  /** `open`: a room without windows that stands open to its neighbours. */
  constructor(windowed: boolean, open = false) {
    this.windowed = windowed;
    this.open = open;
    this.day = windowed ? 0.00045 : 0;
  }

  private total(light: ZoneLight, out: THREE.Vector3, lampShare = 1) {
    return out.copy(light.day).multiplyScalar(this.day).addScaledVector(light.lamps, this.lamps * lampShare).addScalar(this.base * lampShare + FLOOR);
  }

  /** Whichever source dominates explains the difference between the estimate and what was measured. */
  learn(light: ZoneLight, average: number) {
    if (!this.windowed) return this.learnBorrowed(luminance(light.day), luminance(light.lamps), average);
    const day = this.day * luminance(light.day), lamps = this.lamps * luminance(light.lamps);
    if (day > lamps * 2) this.day *= THREE.MathUtils.clamp((average - lamps) / day, 0.05, 20);
    else if (lamps > day * 2) this.lamps *= THREE.MathUtils.clamp((average - day) / lamps, 0.05, 20);
  }

  /** Daylight reaching a windowless room through its doorways shows in how it changed since the last measurement. */
  private learnBorrowed(day: number, lamps: number, average: number) {
    const { last } = this;
    // Until there are two measurements to compare: by day, an open doorway supplies nearly all of its light.
    if (!last && this.open && day > 1) this.day = (0.97 * average) / day;
    if (last && Math.abs(last.lamps - lamps) < 1e-3 && Math.max(day, last.day) > 1.3 * Math.min(day, last.day)) {
      this.day = Math.max(0, (average - last.average) / (day - last.day));
      if (this.day * day > average) this.day = average / day;
    }
    if (lamps > 0) this.lamps = Math.max(0, average - this.day * day) / lamps;
    this.base = Math.max(0, average - this.day * day - this.lamps * lamps);
    this.last = { day, lamps, average };
  }

  /** How many times brighter the room is overall. */
  change(now: ZoneLight, then: ZoneLight, lampShare = 1) {
    return luminance(this.total(now, scratch, lampShare)) / luminance(this.total(then, scratch, lampShare));
  }

  /** How many times brighter each channel is now than it was then. `lampShare` is how much of the lamp light to count. */
  ratio(now: ZoneLight, then: ZoneLight, out: THREE.Vector3, lampShare = 1) {
    this.total(now, out, lampShare).divide(this.total(then, scratch, lampShare));
    return out.clampScalar(1e-5, 1e5);
  }
}
const scratch = new THREE.Vector3();
