import * as THREE from 'three';
import { textureQueue } from '../materials/queue';

/** Live three.js objects shared between scene modules without going through React. */
export const sceneRefs = {
  /** Walls, floors, ceilings and fixtures. Children carry the userData described in apartment/geometry.ts. */
  shell: null as THREE.Group | null,
  /** Placed item id → its root group (userData.itemId). */
  items: new Map<string, THREE.Group>(),
  /** The point the camera is looking at / orbiting. */
  target: new THREE.Vector3(),
  scene: null as THREE.Scene | null,
  camera: null as THREE.PerspectiveCamera | null,
  /** The neighbourhood outside the windows. */
  /** The eye is inside a room, in any camera mode: show the real outdoors instead of the studio backdrop. */
  inside: false,
  exterior: null as THREE.Group | null,
  /** Average dollhouse backdrop colour, as displayed (linear). */
  backdrop: new THREE.Color(),
  sky: null as THREE.DataTexture | null,
  /** Current auto exposure including the user's compensation. */
  exposure: 1,
  /** Ambient light the open views add so that windowless rooms stay readable. */
  fill: 0,
  /** Parts of the scene still being built; lighting waits for them. */
  building: 0,
  /** How far the first light bake has come, 0 to 1, and whether light, reflections and exposure are all in. */
  lit: 0,
  ready: false,
  /** False while bounced light or exposure is still catching up. */
  settled: false,
  /** Shows the piece being placed at a screen position; true if it fits there. Set by Interaction. */
  tryPlace: null as ((x: number, y: number) => boolean) | null,
  /** Linear RGB gain that partly neutralises the colour of the light. */
  whiteBalance: new THREE.Vector3(1, 1, 1),
};

/** Bumped whenever something that affects light changes; the GI controller watches it. */
export const lightingVersion = { value: 0, /** As `value`, but not counting changes of the sky alone. */ indoors: 0 };
export const invalidateLighting = (skyOnly = false) => { lightingVersion.value++; if (!skyOnly) lightingVersion.indoors++; wake.now(); };

/** Rendering sleeps while nothing changes; anything that changes the picture calls this. Set by the viewport. */
export const wake = { now: () => {}, /** Something visible changed that no store or camera knows about. */ changed: () => {} };
if (textureQueue) textureQueue.onArrive = () => { wake.changed(); wake.now(); };

// Handy when inspecting the running app from the browser console.
if (import.meta.env?.DEV && typeof window !== 'undefined') Object.assign(window, { sceneRefs, lightingVersion, invalidateLighting });
