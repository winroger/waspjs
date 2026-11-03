/** WaspJS — Mesh ownership, centroids and oriented bounds; JS Rhino host adapters. */
import * as THREE from 'three';

/**
 * Oriented vertex bounds for prepared meshes, including local placement only.
 * JS host-API adapter: Rhino Box(plane, geometry) in Field.from_boundaries.
 * Open/degenerate triangles are valid bounds; this performs no containment test.
 * @internal Returns frame-coordinate bounds without changing meshes or frame.
 */
export function fieldBoundaryBounds(boundaries, plane) {
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3(),
    local = new THREE.Vector3();
  for (const mesh of boundaries) {
    const position = mesh.geometry.getAttribute('position');
    const matrix = mesh.matrixAutoUpdate
      ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
      : mesh.matrix;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(matrix).sub(plane.origin);
      local.set(point.dot(plane.xAxis), point.dot(plane.yAxis), point.dot(plane.zAxis));
      bounds.expandByPoint(local);
    }
  }
  return bounds;
}
/**
 * Copy a core mesh with independent geometry buffers, preserving local placement.
 * JS host-API adapter: Rhino Mesh.Duplicate used by src/wasp/core/parts.py and
 * colliders.py; there is no corresponding GH-Wasp utility function.
 * Three.js Mesh.clone() alone shares geometry; BufferGeometry.clone() copies its
 * index, attributes and bounds without carrying over a geometry-bound BVH cache.
 * Material objects retain Three.js sharing semantics. Viewer children and custom
 * geometry userData are outside this core geometry-ownership contract.
 * @internal Exported for core-module imports, excluded from the package entry point.
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Mesh}
 */
export function copyMesh(mesh) {
  const copy = mesh.clone();
  copy.geometry = mesh.geometry.clone();
  return copy;
}

/**
 * Compute the area-weighted centroid of a BufferGeometry mesh's triangles.
 * JS host-API adapter: Rhino AreaMassProperties.Compute(mesh).Centroid, used by
 * src/wasp/core/parts.py. This is a centroid calculation, not an AreaMass port.
 * Uses local mesh placement, excluding scene parents, as meshToData does.
 * Areas are measured after placement so nonuniform scale reweights faces.
 * Zero-area meshes return the origin, matching the measured Rhino cases.
 * @internal Not exported from the package entry point.
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Vector3}
 */
export function meshAreaCentroid(mesh) {
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex();
  const centroid = new THREE.Vector3();
  if (!position) return centroid;
  const transform = mesh.matrixAutoUpdate
    ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    : mesh.matrix;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
  const ab = new THREE.Vector3(),
    ac = new THREE.Vector3();
  const count = index ? index.count : position.count;
  let totalArea = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(transform);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(transform);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(transform);
    const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length();
    centroid.addScaledVector(a, area).addScaledVector(b, area).addScaledVector(c, area);
    totalArea += area;
  }
  // Twice-area weights cancel; each triangle's centroid is (a + b + c) / 3.
  return totalArea > 0 ? centroid.divideScalar(3 * totalArea) : centroid.set(0, 0, 0);
}
