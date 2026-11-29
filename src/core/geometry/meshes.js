/** WaspJS — mesh ownership, local placement and centroids; JS adapters for Rhino Mesh. */
import * as THREE from 'three';

/**
 * Return a mesh's local placement without updating or mutating the mesh.
 * Pending position/quaternion/scale are composed when matrixAutoUpdate is set;
 * scene-parent transforms are presentation state and are excluded.
 * @internal
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Matrix4} A new matrix, or the mesh's own matrix when it is managed manually
 */
export function localMatrix(mesh) {
  return mesh.matrixAutoUpdate
    ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    : mesh.matrix;
}

/**
 * Copy a core mesh with independent geometry buffers, preserving local placement.
 * JS adapter for Rhino Mesh.Duplicate, used by GH parts.py and colliders.py.
 * Three.js Mesh.clone() alone shares geometry; BufferGeometry.clone() copies its
 * index, attributes and bounds without carrying over a geometry-bound BVH cache.
 * Material objects keep Three.js sharing semantics. Viewer children and custom
 * geometry userData are outside this core geometry-ownership contract.
 * @internal
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Mesh}
 */
export function copyMesh(mesh) {
  const copy = mesh.clone();
  copy.geometry = mesh.geometry.clone();
  return copy;
}

/**
 * Copy a mesh with independent buffers and apply a placement to the copy's local
 * matrix; the source mesh is unchanged.
 * @internal
 * @param {THREE.Mesh} mesh
 * @param {THREE.Matrix4} matrix
 * @returns {THREE.Mesh}
 */
export function transformMesh(mesh, matrix) {
  const copy = copyMesh(mesh);
  copy.applyMatrix4(matrix);
  return copy;
}

/**
 * Compute the area-weighted centroid of a BufferGeometry mesh's triangles.
 * JS adapter for Rhino AreaMassProperties.Compute(mesh).Centroid, used by GH
 * parts.py. This is a centroid calculation, not an AreaMass port.
 * Uses the local mesh placement, as meshToData does. Areas are measured after
 * placement, so nonuniform scale reweights faces. Zero-area meshes return the
 * origin, matching the measured Rhino cases.
 * @internal
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Vector3}
 */
export function meshAreaCentroid(mesh) {
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex();
  const centroid = new THREE.Vector3();
  if (!position) return centroid;
  const matrix = localMatrix(mesh);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const count = index ? index.count : position.count;
  let totalArea = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(matrix);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(matrix);
    const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length();
    centroid.addScaledVector(a, area).addScaledVector(b, area).addScaledVector(c, area);
    totalArea += area;
  }
  // Twice-area weights cancel; each triangle's centroid is (a + b + c) / 3.
  return totalArea > 0 ? centroid.divideScalar(3 * totalArea) : centroid.set(0, 0, 0);
}
