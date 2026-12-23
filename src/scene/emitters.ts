import * as THREE from 'three';
import { kelvinToRGB } from '../catalog/kelvin';

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();

function area(mesh: THREE.Mesh) {
  const p = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.index;
  const n = index ? index.count : p.count;
  let total = 0;
  for (let i = 0; i < n; i += 3) {
    const at = (k: number) => (index ? index.getX(i + k) : i + k);
    a.fromBufferAttribute(p, at(0)); b.fromBufferAttribute(p, at(1)); c.fromBufferAttribute(p, at(2));
    total += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return total;
}

/** Gives glowing meshes the luminance (knit) that makes them emit exactly `lumens` as diffuse surfaces. */
export function setEmission(root: THREE.Object3D, light: { on: boolean; lumens: number; temperature: number } | undefined) {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.emitter) meshes.push(o as THREE.Mesh); });
  const total = meshes.reduce((sum, m) => sum + area(m), 0);
  for (const mesh of meshes) {
    const material = (mesh.material as THREE.MeshStandardMaterial).clone();
    material.emissive.setRGB(...kelvinToRGB(light?.temperature ?? 2700));
    material.emissiveIntensity = light?.on ? light.lumens / 1000 / (Math.PI * Math.max(total, 1e-4)) : 0;
    mesh.material = material;
    mesh.castShadow = false;
  }
  return meshes.length;
}
