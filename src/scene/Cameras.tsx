/** The one camera: orbit (dollhouse), walk and plan views. The behaviour lives in navigationController. */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type * as THREE from 'three';
import { createNavigation } from './navigationController';

export default function Cameras() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const nav = useRef<ReturnType<typeof createNavigation>>(null);

  useEffect(() => {
    const created = createNavigation(camera, gl.domElement);
    nav.current = created;
    const disconnect = created.connect();
    return () => {
      disconnect();
      nav.current = null;
    };
  }, [camera, gl]);

  useFrame((_, delta) => nav.current?.update(delta));
  return null;
}
