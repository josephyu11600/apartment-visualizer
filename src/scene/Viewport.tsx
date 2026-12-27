import './shaderPatches';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode, type EffectComposer as Composer } from 'postprocessing';
import * as THREE from 'three';
import { cutMaterial, roomAt } from '../apartment/geometry';
import { useStore } from '../store';
import { WhiteBalance } from './CameraColor';
import { Backdrop } from './backdrop';
import Cameras from './Cameras';
import { Items, Shell } from './Content';
import { Exterior } from './Exterior';
import Interaction from './Interaction';
import { Lighting } from './Lighting';
import Measurements from './Measurements';
import { PhotoMode } from './PhotoMode';
import { Curtain, Later } from './Curtain';
import { Quality } from './Quality';
import { RefinePass } from './RefinePass';
import { outdoorScale, setOutdoorScale } from './outdoorView';
import { navigation } from './navigation';
import { sceneRefs, wake } from './refs';
import type { SkyState } from './sun';

const backdrop = new Backdrop();
/** The canvas is this sharp at most. Moving views are drawn at fewer pixels than that, still ones are refined up to it (see Quality.tsx). */
const MAX_DPR = 2;

function SceneBinding() {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    sceneRefs.scene = scene;
    sceneRefs.camera = camera as THREE.PerspectiveCamera;
  }, [scene, camera]);
  useFrame(() => {
    const { cameraMode, apartment } = useStore.getState();
    const { x, y, z } = camera.position;
    const room = apartment && y < apartment.defaults.ceilingHeight ? roomAt(apartment, x, z) : undefined;
    cutMaterial.emissiveIntensity = 0.42 * (1 - 0.85 * ((scene.userData.sky as SkyState | undefined)?.night ?? 0)) / sceneRefs.exposure;
    const w = sceneRefs.whiteBalance;
    cutMaterial.emissive.set('#a9a6a0');
    cutMaterial.emissive.setRGB(cutMaterial.emissive.r / w.x, cutMaterial.emissive.g / w.y, cutMaterial.emissive.b / w.z);
    sceneRefs.inside = cameraMode === 'walk' || (cameraMode === 'orbit' && !!room);
    if (sceneRefs.inside) {
      scene.background = sceneRefs.sky;
      setOutdoorScale(scene, outdoorScale(scene.userData.sky as SkyState | undefined, sceneRefs.exposure));
    }
    else {
      const sky = scene.userData.sky as SkyState | undefined;
      if (!sky) return;
      backdrop.update(sky, sceneRefs.whiteBalance);
      scene.background = backdrop.texture;
      scene.backgroundIntensity = 1 / sceneRefs.exposure;
      sceneRefs.backdrop.copy(backdrop.middle);
    }
  });
  return null;
}

/** Stops drawing when the picture can't change, so an open tab costs nothing and the GPU is free for the next move. */
function SleepWhenIdle() {
  const setFrameloop = useThree((s) => s.setFrameloop);
  const gl = useThree((s) => s.gl);
  const state = useMemo(() => ({ last: performance.now(), asleep: false }), []);
  useEffect(() => {
    const rouse = () => {
      state.last = performance.now();
      if (!state.asleep || useStore.getState().renderMode === 'photo') return;
      state.asleep = false;
      setFrameloop('always');
    };
    wake.now = rouse;
    const events = ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup', 'touchstart', 'touchmove', 'dragover', 'resize', 'focus', 'visibilitychange'];
    for (const e of events) window.addEventListener(e, rouse, { capture: true, passive: true });
    const unsubscribe = useStore.subscribe(rouse);
    const resized = new ResizeObserver(rouse);
    resized.observe(gl.domElement);
    return () => {
      wake.now = () => {};
      for (const e of events) window.removeEventListener(e, rouse, { capture: true });
      unsubscribe();
      resized.disconnect();
    };
  }, [gl, setFrameloop, state]);
  useFrame(() => {
    if (navigation.moving || !sceneRefs.settled) { state.last = performance.now(); return; }
    if (state.asleep || performance.now() - state.last < 2500) return;
    state.asleep = true;
    setFrameloop('demand');
  });
  return null;
}

function SaveImage() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const save = () => {
      if (useStore.getState().renderMode !== 'live') return;
      wake.now();
      requestAnimationFrame(() => gl.domElement.toBlob((blob) => blob && download(blob), 'image/png'));
    };
    window.addEventListener('viewport:save-image', save);
    return () => window.removeEventListener('viewport:save-image', save);
  }, [gl]);
  return null;
}

export function download(blob: Blob, name = `apartment-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export default function Viewport() {
  const apartment = useStore((s) => s.apartment);
  const photo = useStore((s) => s.renderMode === 'photo');
  // Each apartment opens behind the curtain, which lifts once that one is lit.
  const [shown, setShown] = useState<typeof apartment>(null);
  const ready = shown === apartment;
  const [progress, setProgress] = useState(0);
  const composer = useRef<Composer>(null);
  const occlusion = useRef(null);
  // Leaving the effect chain disposes of it, so each apartment gets its own.
  const refine = useMemo(() => new RefinePass(), [apartment]); // eslint-disable-line
  const reveal = useCallback(() => setShown(apartment), [apartment]);
  if (!apartment) return null;
  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <Canvas
        shadows="percentage" flat dpr={[1, MAX_DPR]} frameloop={photo ? 'never' : 'always'}
        gl={{ antialias: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
        camera={{ fov: 45, near: 0.05, far: 2000, position: [10, 12, 16] }}
      >
        <SceneBinding />
        <SaveImage />
        <SleepWhenIdle />
        <Suspense fallback={null}>
          <Shell apartment={apartment} />
          <Items />
          <Later><Exterior apartment={apartment} /></Later>
        </Suspense>
        <Cameras />
        <Lighting apartment={apartment} />
        <Interaction />
        <Measurements />
        {!ready ? <Curtain onReady={reveal} onProgress={setProgress} /> : <>
        <Quality composer={composer} refine={refine} occlusion={occlusion} />
        <EffectComposer ref={composer} multisampling={window.devicePixelRatio > 1.4 ? 0 : 4} enableNormalPass={false}>
          <N8AO ref={occlusion} aoRadius={0.7} distanceFalloff={0.8} intensity={3.2} quality="medium" halfRes color="black" />
          <Bloom intensity={0.035} luminanceThreshold={0} luminanceSmoothing={0} mipmapBlur radius={0.72} />
          <WhiteBalance />
          <ToneMapping mode={ToneMappingMode.AGX} />
          <SMAA />
          <primitive object={refine} />
        </EffectComposer>
        </>}
      </Canvas>
      <div className={ready ? 'curtain open' : 'curtain'} role="progressbar" aria-label="Preparing the room" aria-valuenow={progress} aria-hidden={ready}>
        <p>Preparing the room</p>
        <i style={{ transform: `scaleX(${progress / 100})` }} />
      </div>
      {photo && <PhotoMode />}
    </div>
  );
}
