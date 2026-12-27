/** Trades detail for speed while the view moves, and gives all of it back when the view rests. */
import { useFrame, useThree } from '@react-three/fiber';
import type { EffectComposer as Composer } from 'postprocessing';
import { useEffect, useMemo, type RefObject } from 'react';
import * as THREE from 'three';
import { useStore } from '../store';
import { navigation } from './navigation';
import type { RefinePass } from './RefinePass';
import { lightingVersion, sceneRefs, wake } from './refs';
import { sampleShift } from './shaderPatches';

/** Shifted frames in a finished picture. */
export const REFINE_FRAMES = 32;
/** Pixels per point beyond which extra ones cost far more frame time in a moving view than they add in sharpness. */
const MOVING_DPR = 1.5;
const SMALLEST_DPR = 0.9;

/** The n-th value of an evenly spreading sequence between 0 and 1. */
export function halton(n: number, base: number) {
  let value = 0, f = 1;
  for (let i = n; i > 0; i = Math.floor(i / base)) { f /= base; value += f * (i % base); }
  return value;
}

interface AmbientOcclusion { configuration: { accumulate: boolean }; lastProjectionMatrix: THREE.Matrix4 }

export function Quality({ composer, refine, occlusion }: { composer: RefObject<Composer | null>; refine: RefinePass; occlusion: RefObject<AmbientOcclusion | null> }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const state = useMemo(() => ({
    view: new THREE.Matrix4(), fov: 0, aspect: 0, exposure: 0, version: -1, dirty: true, still: 0,
    average: 1 / 60, slow: 0, scale: Math.min(1, MOVING_DPR / gl.getPixelRatio()), applied: 1, size: new THREE.Vector2(), full: new THREE.Vector2(),
  }), [gl]);
  if (import.meta.env.DEV) Object.assign(window, { quality: { state, refine, composer, occlusion } });
  useEffect(() => useStore.subscribe(() => { state.dirty = true; }), [state]);
  useEffect(() => { const was = wake.changed; wake.changed = () => { state.dirty = true; }; return () => { wake.changed = was; }; }, [state]);

  // Drawn at a lower resolution inside the effect chain only: resizing the canvas itself would blank it for a frame.
  const resize = () => {
    const c = composer.current;
    if (!c) return;
    // The library appends a plain copy to the screen, which would paint over the refined picture.
    for (const pass of c.passes.slice(c.passes.indexOf(refine) + 1)) pass.enabled = false;
    gl.getDrawingBufferSize(state.size);
    if (state.applied === state.scale && state.full.equals(state.size)) return;
    // The composer resets itself to full size whenever the canvas changes.
    state.full.copy(state.size);
    state.applied = state.scale;
    const w = Math.max(1, Math.round(state.size.x * state.scale)), h = Math.max(1, Math.round(state.size.y * state.scale));
    c.inputBuffer.setSize(w, h);
    c.outputBuffer.setSize(w, h);
    for (const pass of c.passes) pass.setSize(w, h);
  };

  useFrame((_, delta) => {
    const smallest = Math.min(1, SMALLEST_DPR / gl.getPixelRatio());
    if (navigation.moving && delta < 0.25) {
      state.average += (delta - state.average) * 0.15;
      state.slow = state.average > 1 / 40 ? state.slow + delta : 0;
      // Steps down only, and only until reloading: going back and forth reads as flicker. Resting restores the detail anyway.
      if (state.slow > 0.35 && state.scale > smallest) { state.scale = Math.max(smallest, state.scale * 0.8); state.slow = 0; state.average = 1 / 60; }
    }
    resize();

    const moved = !state.view.equals(camera.matrixWorld) || state.fov !== camera.fov || state.aspect !== camera.aspect;
    const drifting = Math.abs(Math.log2(sceneRefs.exposure / (state.exposure || 1))) > 0.004;
    if (moved || drifting || state.dirty || state.version !== lightingVersion.value || navigation.moving || !sceneRefs.settled || useStore.getState().interacting) {
      state.view.copy(camera.matrixWorld);
      state.fov = camera.fov; state.aspect = camera.aspect;
      state.exposure = sceneRefs.exposure;
      state.version = lightingVersion.value;
      state.dirty = false;
      state.still = 0;
    } else state.still++;

    const ao = occlusion.current;
    if (state.still < 3) {
      if (refine.count) { refine.count = 0; refine.shift.set(0, 0); sampleShift.x = sampleShift.y = 0; camera.clearViewOffset(); if (ao) ao.configuration.accumulate = false; }
      return;
    }
    refine.adding = refine.count < REFINE_FRAMES;
    if (!refine.adding) return;
    const n = ++refine.count, w = Math.round(state.size.x * state.applied), h = Math.round(state.size.y * state.applied);
    refine.shift.set(halton(n, 2) - 0.5, halton(n, 3) - 0.5);
    // A view offset counts down the screen, texture rows count up.
    camera.setViewOffset(w, h, refine.shift.x, -refine.shift.y, w, h);
    // Each frame also takes its shadow samples elsewhere.
    sampleShift.x = n * 47 % 128; sampleShift.y = n * 17 % 128;
    if (ao) { ao.configuration.accumulate = true; ao.lastProjectionMatrix.copy(camera.projectionMatrix); }
  }, 0.5);
  return null;
}
