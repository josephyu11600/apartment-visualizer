import type { PatternKind } from './generate';

/** What each pattern averages to: linear colour and roughness. Stands in until the real maps have been drawn. */
export const AVERAGES: Record<PatternKind, { albedo: [number, number, number] | null; roughness: number }> = {
  'oak': { albedo: [0.403, 0.235, 0.103], roughness: 0.437 },
  'light-oak': { albedo: [0.567, 0.414, 0.244], roughness: 0.435 },
  'walnut': { albedo: [0.138, 0.064, 0.030], roughness: 0.435 },
  'herringbone-oak': { albedo: [0.410, 0.241, 0.106], roughness: 0.439 },
  'concrete': { albedo: [0.340, 0.326, 0.299], roughness: 0.553 },
  'tile-white': { albedo: [0.779, 0.771, 0.740], roughness: 0.211 },
  'tile-grey': { albedo: [0.288, 0.288, 0.279], roughness: 0.211 },
  'tile-hex': { albedo: [0.740, 0.732, 0.694], roughness: 0.276 },
  'marble': { albedo: [0.764, 0.750, 0.723], roughness: 0.133 },
  'carpet': { albedo: [0.351, 0.317, 0.270], roughness: 0.949 },
  'brick': { albedo: [0.328, 0.141, 0.101], roughness: 0.842 },
  'paint': { albedo: null, roughness: 0.850 },
  'fabric': { albedo: [0.531, 0.507, 0.459], roughness: 0.902 },
  'leather': { albedo: [0.276, 0.170, 0.104], roughness: 0.444 },
  'steel': { albedo: null, roughness: 0.300 },
  'brass': { albedo: null, roughness: 0.250 },
  'wood-oak': { albedo: [0.446, 0.261, 0.115], roughness: 0.439 },
  'wood-walnut': { albedo: [0.144, 0.067, 0.031], roughness: 0.422 },
  'wood-white': { albedo: [0.876, 0.859, 0.809], roughness: 0.393 },
  'wood-black': { albedo: [0.023, 0.019, 0.017], roughness: 0.453 },
  'rug': { albedo: [0.493, 0.453, 0.385], roughness: 0.969 },
};
