/** Keeps the canvas covered until the room can be shown finished: built, compiled and lit. */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { inTurn } from './building';
import { sceneRefs } from './refs';

/** Shows the scene anyway after this long; a rough picture beats none. */
const PATIENCE_MS = 30_000;

/** Compiles every surface off the main thread, a few at a time, for the buffers they will be drawn into. */
async function compile(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const parts = [sceneRefs.shell, ...sceneRefs.items.values(), sceneRefs.exterior].filter((o): o is THREE.Group => !!o);
  const pending: Promise<unknown>[] = [];
  for (const part of parts) {
    const was = gl.getRenderTarget();
    gl.setRenderTarget(target);
    try { pending.push(gl.compileAsync(part, camera, scene)); } finally { gl.setRenderTarget(was); }
    await new Promise((next) => setTimeout(next));
  }
  await Promise.all(pending);
  target.dispose();
}

export function Curtain({ onReady, onProgress }: { onReady(): void; onProgress(part: number): void }) {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene), camera = useThree((s) => s.camera);
  const state = useRef({ compiling: false, compiled: false, started: performance.now(), told: -1, done: false });
  // Any frame callback with a priority stops the scene from drawing itself, so nothing unfinished costs time.
  useFrame(() => {
    const s = state.current;
    if (s.done) return;
    const lit = sceneRefs.lit;
    if (lit > 0 && !s.compiling) {
      s.compiling = true;
      void compile(gl, scene, camera).catch(() => {}).then(() => { s.compiled = true; });
    }
    const part = Math.round(100 * (sceneRefs.building ? 0.1 : 0.2 + 0.7 * lit + (s.compiled ? 0.1 : 0)));
    if (part !== s.told) onProgress((s.told = part));
    if ((lit >= 1 && s.compiled && sceneRefs.ready) || performance.now() - s.started > PATIENCE_MS) { s.done = true; onReady(); }
  }, 1);
  return null;
}

/** Mounts its children once everything queued before them has been built. */
export function Later({ children }: { children: React.ReactNode }) {
  const [now, setNow] = useState(false);
  useEffect(() => { let live = true; void inTurn(() => { if (live) setNow(true); }); return () => { live = false; }; }, []);
  return now ? children : null;
}
