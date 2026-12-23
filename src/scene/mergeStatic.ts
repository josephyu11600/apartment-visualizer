import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

// Picking runs on every pointer move; a bounds tree makes it hundreds of times cheaper than testing each triangle.
const plainRaycast = THREE.Mesh.prototype.raycast;
THREE.Mesh.prototype.raycast = function (raycaster, hits) {
  const indexed = (this.geometry as { boundsTree?: unknown }).boundsTree;
  (indexed ? acceleratedRaycast : plainRaycast).call(this, raycaster, hits);
};
Object.assign(THREE.BufferGeometry.prototype, { computeBoundsTree, disposeBoundsTree });

export function buildBounds(root: THREE.Object3D) {
  root.traverse((o) => {
    const geometry = (o as THREE.Mesh).geometry as (THREE.BufferGeometry & { boundsTree?: unknown }) | undefined;
    if (geometry?.attributes?.position && !geometry.boundsTree) geometry.computeBoundsTree();
  });
}

/** Objects that move, or carry their own identity, stay separate. */
const isBoundary = (o: THREE.Object3D) => !!(o.userData.kind || o.userData.dynamic || o.userData.itemId || o.userData.shadowOnly || o.userData.emitter);

/** Merges everything under each identified part (a wall, a fixture, an opening) into one mesh per material. */
export function mergeStatic(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const parts: THREE.Object3D[] = [];
  root.traverse((o) => { if (o === root || isBoundary(o)) parts.push(o); });
  for (const part of parts) {
    if ((part as THREE.Mesh).isMesh || part.userData.dynamic) continue;
    const inverse = part.matrixWorld.clone().invert();
    const buckets = new Map<string, { material: THREE.Material; sample: THREE.Mesh; meshes: THREE.Mesh[] }>();
    const visit = (o: THREE.Object3D) => {
      for (const child of o.children) {
        if (isBoundary(child)) continue;
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh && !Array.isArray(mesh.material) && mesh.visible) {
          const key = [mesh.material.uuid, mesh.castShadow, mesh.receiveShadow, mesh.renderOrder, JSON.stringify(mesh.userData)].join();
          const bucket = buckets.get(key) ?? buckets.set(key, { material: mesh.material, sample: mesh, meshes: [] }).get(key)!;
          bucket.meshes.push(mesh);
        }
        visit(child);
      }
    };
    visit(part);
    for (const { material, sample, meshes } of buckets.values()) {
      if (meshes.length < 2) continue;
      // Mirrored parts would turn inside out when their transform is baked in.
      const usable = meshes.filter((m) => m.matrixWorld.determinant() > 0 && m.children.length === 0);
      if (usable.length < 2) continue;
      const geometry = mergeGeometries(usable.map((m) => normalised(m.geometry, new THREE.Matrix4().multiplyMatrices(inverse, m.matrixWorld))));
      if (!geometry) continue;
      const merged = new THREE.Mesh(geometry, material);
      merged.castShadow = sample.castShadow;
      merged.receiveShadow = sample.receiveShadow;
      merged.renderOrder = sample.renderOrder;
      merged.userData = { ...sample.userData };
      for (const m of usable) { m.removeFromParent(); m.geometry.dispose(); }
      part.add(merged);
    }
  }
  return root;
}

function normalised(source: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  const g = new THREE.BufferGeometry();
  const count = source.attributes.position!.count;
  g.setAttribute('position', source.attributes.position!.clone());
  if (source.attributes.normal) g.setAttribute('normal', source.attributes.normal.clone());
  g.setAttribute('uv', source.attributes.uv?.clone() ?? new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  g.setIndex(source.index?.clone() ?? Array.from({ length: count }, (_, i) => i));
  if (!source.attributes.normal) g.computeVertexNormals();
  return g.applyMatrix4(matrix);
}
