import * as THREE from 'three';
import { sceneRefs } from './refs';
import type { SkyState } from './sun';

/**
 * Daylit streets are 20-50 times brighter than a room. Eyes and phone cameras compress that, so what is SEEN through the
 * window is scaled down to stay readable, while the light coming IN keeps its true strength (captures use scale 1).
 */
export function outdoorScale(sky: SkyState | undefined, exposure: number) {
  if (!sky) return 1;
  const illuminance = sky.night > 0.95 ? 0 : sky.lightIntensity * Math.max(0.15, sky.lightDirection.y) + sky.skyIlluminance;
  const brightness = exposure * illuminance * 0.35 / Math.PI;
  return THREE.MathUtils.clamp(1.0 / Math.max(brightness, 1e-6), 0.02, 1);
}

const uniform = { value: 1 };
const patched = new WeakSet<THREE.Material>();

/** Applies the scale to the neighbourhood and the visible sky. Returns the previous scale. */
export function setOutdoorScale(scene: THREE.Scene, scale: number) {
  const previous = uniform.value;
  uniform.value = scale;
  scene.backgroundIntensity = scene.background === sceneRefs.sky ? scale * 0.6 : 1;
  // Scaling the finished pixel keeps contrast; dimming only the albedo would leave the sky's reflection as a white veil.
  sceneRefs.exterior?.traverse((o) => {
    const material = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!material || patched.has(material)) return;
    patched.add(material);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.outdoorScale = uniform;
      shader.fragmentShader = `uniform float outdoorScale;\n${shader.fragmentShader}`.replace('#include <opaque_fragment>', 'outgoingLight *= outdoorScale;\n#include <opaque_fragment>');
    };
    material.customProgramCacheKey = () => 'outdoor-view';
    material.needsUpdate = true;
  });
  return previous;
}

/** Photo mode can't run shader patches, so there the neighbourhood gets matt, darkened copies. */
export function outdoorCopy(material: THREE.MeshStandardMaterial) {
  // No specular: at this distance it is only a sheen of sky that would wash the view out.
  const copy = new THREE.MeshPhysicalMaterial({
    color: material.color.clone().multiplyScalar(uniform.value), map: material.map, vertexColors: material.vertexColors,
    emissive: material.emissive, emissiveMap: material.emissiveMap,
    // Baked haze is emissive too and has to dim along with the rest.
    emissiveIntensity: material.emissiveIntensity * uniform.value,
    roughness: 1, specularIntensity: 0,
  });
  return copy;
}
