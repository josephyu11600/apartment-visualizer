import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Effect } from 'postprocessing';
import * as THREE from 'three';
import { sceneRefs } from './refs';

class WhiteBalanceEffect extends Effect {
  constructor() {
    super('WhiteBalanceEffect', 'uniform vec3 gain; void mainImage(const in vec4 c, const in vec2 uv, out vec4 o) { o = vec4(c.rgb * gain, c.a); }', {
      uniforms: new Map([['gain', new THREE.Uniform(new THREE.Vector3(1, 1, 1))]]),
    });
  }
}

/** Partial automatic white balance, applied to linear light before tone mapping. */
export function WhiteBalance() {
  const effect = useMemo(() => new WhiteBalanceEffect(), []);
  useFrame(() => { (effect.uniforms.get('gain')!.value as THREE.Vector3).copy(sceneRefs.whiteBalance); });
  return <primitive object={effect} dispose={null} />;
}
