import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { kelvinToRGB } from '../catalog/kelvin';
import { getAsset } from '../catalog';
import { tiltQuaternion, transformPoint } from '../catalog/orientation';
import { useStore } from '../store';
import type { Apartment } from '../apartment/schema';
import { LightingController, type LampLight } from './LightingController';
import { navigation } from './navigation';
import { invalidateLighting, sceneRefs } from './refs';
import { computeSky, skyTexture, type SkyState } from './sun';

/**
 * Lamps with shadow maps, limited by texture units. Every other lamp still shines, confined to its own zone by the shader
 * (see shaderPatches.ts). Which lamp gets a shadow never depends on the camera: light must not change as you look around.
 */
const POINTS = 2;
const SPOTS = 3;
/** Pools grow in steps, because changing the number of lights recompiles every shader. */
const extra = (lamps: number, shadowed: number) => Math.ceil(Math.max(0, lamps - shadowed) / 4) * 4;

/** Where a lamp has faded to under 1.5 lux it no longer matters; the bounced light carries on from there. */
const reach = (intensity: number) => Math.min(9, Math.sqrt(intensity / 0.0015));

function setNear(camera: THREE.PerspectiveCamera, near: number) {
  camera.near = near;
  camera.updateProjectionMatrix();
}

function apartmentBox(apartment: Apartment) {
  const box = new THREE.Box3();
  for (const w of apartment.walls) for (const [x, z] of [w.start, w.end]) box.expandByPoint(new THREE.Vector3(x, 0, z));
  box.min.y = -0.2;
  box.max.y = Math.max(apartment.defaults.ceilingHeight, ...apartment.walls.map((w) => w.height ?? 0)) + 0.25;
  return box.expandByVector(new THREE.Vector3(0.6, 0, 0.6));
}

export function Lighting({ apartment }: { apartment: Apartment }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const sun = useRef<THREE.DirectionalLight>(null);
  const insideBlend = useRef(0);
  const fill = useRef<THREE.AmbientLight>(null);
  const points = useRef<THREE.PointLight[]>([]);
  const spots = useRef<THREE.SpotLight[]>([]);
  const env = useStore((s) => s.env);
  const items = useStore((s) => s.items);
  const imported = useStore((s) => s.imported);
  const { time, day, weather, lampsOn } = env;
  const skyChanged = useRef(0);

  const controller = useMemo(() => ({ current: null as LightingController | null }), []);
  useEffect(() => {
    const c = new LightingController(gl, scene, apartment);
    controller.current = c;
    sceneRefs.ready = false;
    sceneRefs.lit = 0;
    if (import.meta.env.DEV) Object.assign(window, { lightingController: c });
    invalidateLighting();
    return () => { controller.current = null; c.dispose(); };
  }, [gl, scene, apartment, controller]);

  useEffect(() => {
    const sky = computeSky({ time, day, weather, lampsOn: true, exposure: 0 }, apartment.site);
    // While the time is being dragged, a coarser sky keeps up; the full one follows as soon as it rests.
    const now = performance.now();
    const quick = sceneRefs.sky !== null && now - skyChanged.current < 250;
    skyChanged.current = now;
    sceneRefs.sky = skyTexture(sky, sceneRefs.sky ?? undefined, 512, quick);
    const refine = quick ? setTimeout(() => { sceneRefs.sky = skyTexture(sky, sceneRefs.sky ?? undefined); invalidateLighting(true); }, 140) : undefined;
    scene.userData.sky = sky;
    const light = sun.current!;
    const box = apartmentBox(apartment);
    const centre = box.getCenter(new THREE.Vector3());
    light.color.copy(sky.lightColor);
    light.intensity = sky.lightIntensity;
    light.position.copy(centre).addScaledVector(sky.lightDirection, 40);
    light.target.position.copy(centre);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    // Fit the shadow frustum tightly round the apartment.
    const view = new THREE.Matrix4().lookAt(light.position, centre, THREE.Object3D.DEFAULT_UP).setPosition(light.position).invert();
    const fitted = new THREE.Box3();
    for (let i = 0; i < 8; i++) {
      fitted.expandByPoint(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(view));
    }
    const camera = light.shadow.camera;
    camera.left = fitted.min.x; camera.right = fitted.max.x;
    camera.bottom = fitted.min.y; camera.top = fitted.max.y;
    camera.near = Math.max(0.1, -fitted.max.z - 25); camera.far = -fitted.min.z + 0.5;
    camera.updateProjectionMatrix();
    invalidateLighting(true);
    return () => clearTimeout(refine);
  }, [apartment, scene, time, day, weather]);

  const lamps = useMemo(() => items.flatMap((item) => {
    const asset = getAsset(item.assetId, imported);
    if (!asset?.light || !item.light) return [];
    const [ox, oy, oz] = asset.light.offset;
    const s = item.dims.map((d, i) => d / asset.dims[i]!);
    const position = transformPoint(new THREE.Vector3(ox * s[0]!, oy * s[1]!, oz * s[2]!), asset, item);
    const direction = new THREE.Vector3(0, -1, 0).applyQuaternion(tiltQuaternion(item.tilt)).applyAxisAngle(THREE.Object3D.DEFAULT_UP, item.rotation);
    // Real shades and bulbs are wide, soft sources. A point light would throw razor-sharp rings from the lamp's
    // own rim, so its shadows start just outside the lamp.
    const ownRadius = asset.light.kind === 'point' || asset.light.shaded ? Math.max(item.dims[0], item.dims[2]) / 2 + 0.05 : 0.05;
    return [{ spec: asset.light, light: item.light, ownRadius, position, direction }];
  }), [items, imported]);

  const pointCount = POINTS + extra(lamps.filter((l) => l.spec.kind === 'point').length, POINTS);
  const spotCount = SPOTS + extra(lamps.filter((l) => l.spec.kind === 'spot').length, SPOTS);
  const assign = () => {
    const lit = lamps.filter((l) => l.light.on && lampsOn).sort((a, b) => Number(!!b.spec.shaded) - Number(!!a.spec.shaded) || b.light.lumens - a.light.lumens);
    scene.userData.lamps = lit.map((l) => ({ x: l.position.x, z: l.position.z, light: new THREE.Vector3(...kelvinToRGB(l.light.temperature)).multiplyScalar(l.light.lumens / 1000) })) satisfies LampLight[];
    const chosenPoints = lit.filter((l) => l.spec.kind === 'point');
    const chosenSpots = lit.filter((l) => l.spec.kind === 'spot');
    points.current.forEach((light, i) => {
      const lamp = chosenPoints[i];
      light.intensity = lamp ? lamp.light.lumens / (4 * Math.PI) / 1000 : 0;
      light.distance = lamp ? reach(light.intensity) : 0.01;
      if (lamp) { light.position.copy(lamp.position); light.color.setRGB(...kelvinToRGB(lamp.light.temperature)); setNear(light.shadow.camera, lamp.ownRadius); }
      light.updateMatrixWorld();
    });
    spots.current.forEach((light, i) => {
      const lamp = chosenSpots[i];
      light.intensity = 0;
      light.distance = 0.01;
      if (lamp) {
        light.angle = THREE.MathUtils.degToRad((lamp.spec.angle ?? 60) / 2);
        light.intensity = lamp.light.lumens / (2 * Math.PI * (1 - Math.cos(light.angle))) / 1000;
        light.distance = reach(light.intensity);
        light.penumbra = lamp.spec.shaded ? 1 : 0.7;
        setNear(light.shadow.camera, lamp.ownRadius);
        light.position.copy(lamp.position);
        light.target.position.copy(lamp.position).add(lamp.direction);
        light.color.setRGB(...kelvinToRGB(lamp.light.temperature));
      }
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    });
    invalidateLighting();
  };
  useEffect(assign, [lamps, lampsOn, pointCount, spotCount]); // eslint-disable-line

  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    return () => { gl.shadowMap.autoUpdate = true; };
  }, [gl]);

  useFrame(({ camera }, delta) => {
    const state = useStore.getState();
    const viewer = sceneRefs.inside ? camera.position : null;
    controller.current?.update(Math.min(delta, 0.1), viewer, { busy: state.interacting || navigation.moving, compensation: state.env.exposure });
    insideBlend.current += ((sceneRefs.inside ? 1 : 0) - insideBlend.current) * (1 - Math.exp(-delta * 4));
    // Dollhouse and plan views are for orientation, so windowless rooms get some fill at any exposure.
    const night = (scene.userData.sky as SkyState | undefined)?.night ?? 0;
    fill.current!.color.setRGB(1 / sceneRefs.whiteBalance.x, 1 / sceneRefs.whiteBalance.y, 1 / sceneRefs.whiteBalance.z);
    const preparing = controller.current?.ready ? 0 : 0.9;
    fill.current!.intensity = Math.max(preparing, (1 - insideBlend.current) * (0.3 - 0.25 * night)) / sceneRefs.exposure;
    sceneRefs.lit = controller.current?.progress ?? 0;
    sceneRefs.ready = controller.current?.ready ?? false;
    sceneRefs.fill = fill.current!.intensity;
    sceneRefs.settled = controller.current?.settled ?? false;
  });

  return (
    <>
      <ambientLight ref={fill} intensity={0} />
      <directionalLight ref={sun} castShadow shadow-autoUpdate={false} shadow-mapSize={[4096, 4096]} shadow-bias={-0.0002} shadow-normalBias={0.015} shadow-radius={2.5} />
      {Array.from({ length: pointCount }, (_, i) => (
        <pointLight key={`p${i}`} ref={(l) => { if (l) points.current[i] = l; }} castShadow={i < POINTS} intensity={0} shadow-autoUpdate={false}
          shadow-mapSize={[1024, 1024]} shadow-camera-near={0.03} shadow-camera-far={20} shadow-bias={-0.002} shadow-normalBias={0.02} shadow-radius={7} />
      ))}
      {Array.from({ length: spotCount }, (_, i) => (
        <spotLight key={`s${i}`} ref={(l) => { if (l) spots.current[i] = l; }} castShadow={i < SPOTS} intensity={0} penumbra={0.7} shadow-autoUpdate={false}
          shadow-mapSize={[1024, 1024]} shadow-camera-near={0.05} shadow-bias={-0.0008} shadow-normalBias={0.01} shadow-radius={7} />
      ))}
    </>
  );
}
