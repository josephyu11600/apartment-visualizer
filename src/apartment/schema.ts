/**
 * Apartment file format (v1): the single source of truth for an empty apartment.
 *
 * Units are metres and degrees. Plan coordinates are [x, z]: on a floor plan
 * image, +x is right and +z is DOWN, so points can be read straight off a plan.
 * World coordinates are the same x/z with +y up; the finished floor is y = 0.
 */
import { z } from 'zod';

const metres = z.number().finite();
const positive = metres.positive();
export const Point = z.tuple([metres, metres]).describe('[x, z] in metres; +x right, +z down on the plan');
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected a colour like #f4f1ea');
const Id = z.string().min(1).max(80);

export const FLOOR_MATERIALS = ['oak', 'light-oak', 'walnut', 'herringbone-oak', 'concrete', 'tile-white', 'tile-grey', 'tile-hex', 'marble', 'carpet'] as const;
export const SURFACE_MATERIALS = ['paint', 'tile-white', 'tile-grey', 'brick', 'concrete', 'wood', 'marble', 'metal', 'glass', 'ceramic'] as const;

export const Opening = z.strictObject({
  id: Id,
  type: z.enum(['window', 'door', 'glass-door', 'opening']),
  offset: metres.min(0).describe('distance along the wall from `start` to the near edge of the opening'),
  width: positive,
  height: positive,
  sill: metres.min(0).default(0).describe('height of the bottom edge above the floor'),
  panes: z.number().int().min(1).max(12).default(1).describe('window/glass-door: number of side-by-side panes'),
  hinge: z.enum(['start', 'end']).default('start').describe('door: which jamb carries the hinges'),
  swing: z.enum(['left', 'right']).default('left').describe('door: side of the wall (looking start→end) it opens to'),
  openAngle: metres.min(0).max(120).default(0).describe('door: how far open it is drawn, degrees'),
  frameColor: Hex.optional(),
  style: z.enum(['panel', 'flat', 'louver', 'sliding']).default('panel').describe('door leaf; sliding = `panes` bypass leaves on two tracks'),
  slideOpen: metres.min(0).max(1).default(0).describe('sliding door: 0 closed, 1 leaves fully stacked at the hinge side'),
  paneWidths: z.array(positive).optional().describe('window: relative pane widths from `start`; overrides `panes`'),
  paneSplits: z.array(z.array(metres.min(0).max(1))).optional().describe('window: per pane, heights (0 bottom – 1 top) of horizontal bars'),
  color: Hex.optional().describe('door leaf colour'),
});

export const Wall = z.strictObject({
  id: Id,
  start: Point.describe('centreline start'),
  end: Point.describe('centreline end'),
  thickness: positive.optional(),
  height: positive.optional(),
  exterior: z.boolean().default(false),
  color: Hex.optional().describe('overrides the paint on both faces'),
  material: z.enum(SURFACE_MATERIALS).optional(),
  openings: z.array(Opening).default([]),
});

export const Room = z.strictObject({
  id: Id,
  name: z.string(),
  polygon: z.array(Point).min(3).describe('wall centrelines or inner faces, any winding, not self-intersecting'),
  floor: z.strictObject({
    material: z.enum(FLOOR_MATERIALS).default('oak'),
    color: Hex.optional(),
    direction: metres.default(0).describe('plank direction in degrees; 0 runs along x'),
  }).prefault({}),
  ceilingHeight: positive.optional(),
  wallColor: Hex.optional(),
  outdoor: z.boolean().default(false).describe('balcony/terrace: floor only, no ceiling'),
});

export const Fixture = z.strictObject({
  id: Id,
  type: z.enum(['base-cabinet', 'wall-cabinet', 'tall-cabinet', 'island', 'fridge', 'oven', 'cooktop', 'sink', 'dishwasher', 'toilet', 'vanity', 'bathtub', 'shower', 'washer', 'closet', 'radiator', 'box', 'range', 'microwave', 'stacked-laundry', 'lit-mirror', 'medicine-cabinet', 'roller-shade', 'air-grille', 'light-strip', 'wire-shelf', 'curtain-rod']),
  name: z.string().optional(),
  position: Point.describe('centre of the footprint'),
  elevation: metres.min(0).default(0),
  size: z.tuple([positive, positive, positive]).describe('[width, height, depth]'),
  rotation: metres.default(0).describe('degrees clockwise on the plan; at 0 the front faces +z (down)'),
  color: Hex.optional(),
  material: z.enum(SURFACE_MATERIALS).optional(),
  handles: z.enum(['bar', 'channel', 'none']).default('bar').describe('cabinets: bar pulls, recessed channel, or plain fronts'),
  gloss: z.boolean().default(false).describe('cabinets: high-gloss lacquer'),
});

/** Placed by compass bearing and distance from the apartment, so it can be read off a photo or a map. */
const Landmark = z.strictObject({
  bearing: metres.describe('compass bearing to its centre, degrees'),
  distance: positive.describe('metres'),
  width: positive.describe('across the line of sight, metres'),
  depth: positive.default(30),
  height: positive.describe('above street level, metres'),
  rotation: metres.default(0).describe('degrees away from facing the apartment'),
  facade: z.enum(['grid', 'bands', 'glass', 'brick', 'masonry', 'vertical-fins']).default('grid'),
  color: Hex.default('#c9c5bb'),
  sign: z.strictObject({ text: z.string().max(40), color: Hex.default('#2b6cb0') }).optional(),
  roof: z.enum(['flat', 'solar', 'garden']).default('flat'),
});
export const Surroundings = z.strictObject({
  landmarks: z.array(Landmark).default([]),
  water: z.array(z.strictObject({ bearings: z.tuple([metres, metres]), distances: z.tuple([positive, positive]) })).default([]),
  parks: z.array(z.strictObject({ bearings: z.tuple([metres, metres]), distances: z.tuple([positive, positive]) })).default([]),
  hills: z.array(z.strictObject({ bearings: z.tuple([metres, metres]), distance: positive, height: positive.describe('metres above street level'), color: Hex.default('#6f7d6a') })).default([]),
  /** Generic low city fabric between the landmarks. */
  cityHeight: metres.min(0).default(14).describe('typical height of unnamed buildings; 0 for none'),
  cityRadius: positive.default(900),
  streetGrid: metres.default(0).describe('compass bearing of the main streets'),
});

export const Viewpoint = z.strictObject({
  id: Id,
  name: z.string(),
  position: Point,
  eyeHeight: positive.default(1.6),
  lookAt: Point,
  fov: metres.min(20).max(110).default(70).describe('horizontal field of view, degrees'),
});

export const ScaleCheck = z.strictObject({
  label: z.string().describe('what the source states, e.g. "Bedroom 12\'4\\" wide"'),
  from: Point,
  to: Point,
  expected: positive.describe('stated length in metres'),
  tolerance: positive.default(0.1),
});

export const Apartment = z.strictObject({
  format: z.literal('apartment-visualizer'),
  version: z.literal(1),
  name: z.string().min(1),
  source: z.strictObject({
    listingUrl: z.url().optional(),
    statedArea: positive.optional().describe('listing floor area, m²'),
    notes: z.array(z.string()).default([]).describe('assumptions and guesses made while modelling'),
  }).prefault({}),
  site: z.strictObject({
    latitude: metres.min(-90).max(90).default(40.7),
    longitude: metres.min(-180).max(180).default(-74),
    utcOffset: metres.min(-12).max(14).default(-5).describe('hours, including DST if it applies'),
    northOffset: metres.default(0).describe('compass bearing of the top of the plan, degrees; 90 = plan top faces east'),
    floorElevation: metres.default(12).describe('height of the apartment floor above the street'),
    surroundings: Surroundings.optional().describe('what the windows look out on; a generic city block when omitted'),
  }).prefault({}),
  defaults: z.strictObject({
    ceilingHeight: positive.default(2.6),
    wallThickness: positive.default(0.12),
    wallColor: Hex.default('#f3f0ea'),
    ceilingColor: Hex.default('#fafaf8'),
    trimColor: Hex.default('#f7f6f3'),
    baseboardHeight: metres.min(0).default(0.09),
  }).prefault({}),
  walls: z.array(Wall).min(1),
  rooms: z.array(Room).min(1),
  fixtures: z.array(Fixture).default([]),
  viewpoints: z.array(Viewpoint).default([]),
  scaleChecks: z.array(ScaleCheck).default([]),
});

export type Apartment = z.output<typeof Apartment>;
export type ApartmentInput = z.input<typeof Apartment>;
export type Wall = z.output<typeof Wall>;
export type Opening = z.output<typeof Opening>;
export type Room = z.output<typeof Room>;
export type Fixture = z.output<typeof Fixture>;
export type Surroundings = z.output<typeof Surroundings>;
export type Viewpoint = z.output<typeof Viewpoint>;
export type ScaleCheck = z.output<typeof ScaleCheck>;
export type Vec2 = [number, number];
export type FloorMaterial = (typeof FLOOR_MATERIALS)[number];
export type SurfaceMaterial = (typeof SURFACE_MATERIALS)[number];
