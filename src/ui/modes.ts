import { Footprints, Map, Orbit } from 'lucide-react';
import type { CameraMode } from '../store';

export const MODES = [
  ['orbit', 'Orbit', Orbit],
  ['walk', 'Walk', Footprints],
  ['plan', 'Plan', Map],
] as const satisfies readonly (readonly [CameraMode, string, unknown])[];
