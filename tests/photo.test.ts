import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { facesTurnedAway } from '../src/scene/photo';

describe('facesTurnedAway', () => {
  it('hides a wall from the camera without losing any of the faces that block light', () => {
    const wall = new THREE.BoxGeometry(4, 2.7, 0.2);
    const matrix = new THREE.Matrix4().makeRotationY(0.4).setPosition(1, 1.35, -2);
    const eye = new THREE.Vector3(6, 9, 8);
    const mesh = new THREE.Mesh(facesTurnedAway(wall, matrix, eye), new THREE.MeshBasicMaterial());
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    mesh.updateMatrixWorld(true);
    expect(mesh.geometry.getAttribute('position').count).toBe(wall.index!.count);
    const toward = new THREE.Vector3(1, 1.35, -2).sub(eye).normalize();
    const ray = new THREE.Raycaster(eye, toward);
    expect(ray.intersectObject(mesh)).toHaveLength(0);
    mesh.material.side = THREE.DoubleSide;
    expect(ray.intersectObject(mesh).length).toBeGreaterThan(0);
  });
});
