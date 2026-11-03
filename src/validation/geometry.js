/**
 * WaspJS — explicit runtime geometry checks for checked workflows.
 * JS-specific checks, called from validation/Operations, not from core constructors.
 */
import * as THREE from 'three';
import { modelError } from '../contracts/results.js';

/** @internal Throw a native typed error carrying a input-relative diagnostic location. */
export function invalidInput(code, path, message, ErrorType = TypeError) {
  throw modelError(new ErrorType(message), code, path);
}

/** @internal Check serialized input shape before calling the prepared Plane reader. */
export function assertPlaneDataRecord(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalidInput('invalid_plane', path, 'Expected a serialized frame record');
  }
}

/** @internal A successful check guarantees Vector3 operations, not just XYZ properties. */
export function assertFiniteVector(value, path) {
  if (!(value instanceof THREE.Vector3) || ![value.x, value.y, value.z].every(Number.isFinite)) {
    invalidInput(
      'invalid_vector',
      path,
      `Invalid ${path}: expected a Vector3 with finite coordinates`
    );
  }
}

/** @internal Check mutable frame vectors; the caller checks the owning Plane type. */
export function assertFrame(frame, path) {
  for (const key of ['origin', 'xAxis', 'yAxis', 'zAxis'])
    assertFiniteVector(frame[key], `${path}.${key}`);
  const { xAxis: x, yAxis: y, zAxis: z } = frame;
  if (
    [x, y, z].some((v) => Math.abs(v.lengthSq() - 1) > 1e-8) ||
    new THREE.Vector3().crossVectors(x, y).distanceTo(z) > 1e-8 ||
    Math.abs(x.dot(y)) > 1e-8
  ) {
    invalidInput('invalid_frame', path, 'Expected right-handed orthonormal axes', RangeError);
  }
}

/**
 * Check CPU triangle buffers and local affine pose without mutating bounds/matrices.
 * This check allows empty meshes; specific workflows can require nonempty inputs.
 * Scene-parent transforms are excluded. Nothing is cached between validations.
 * @internal
 */
export function assertTriangleMesh(mesh, path) {
  if (
    !(mesh instanceof THREE.Mesh) ||
    mesh.isSkinnedMesh ||
    mesh.isInstancedMesh ||
    !(mesh.geometry instanceof THREE.BufferGeometry)
  ) {
    invalidInput('invalid_mesh', path, 'Expected a plain Three.js Mesh with BufferGeometry');
  }
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex();
  if (
    position &&
    (typeof position.getX !== 'function' ||
      position.itemSize !== 3 ||
      !Number.isSafeInteger(position.count) ||
      position.count < 0)
  ) {
    invalidInput(
      'invalid_vertices',
      `${path}.geometry.position`,
      'Expected a buffer of XYZ vertices'
    );
  }
  const count = index ? index.count : (position?.count ?? 0);
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count % 3 !== 0 ||
    (index && index.itemSize !== 1)
  ) {
    invalidInput(
      'invalid_triangles',
      `${path}.geometry`,
      'Expected complete indexed or non-indexed triangles',
      RangeError
    );
  }
  const matrix = mesh.matrixAutoUpdate
    ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    : mesh.matrix;
  if (
    !matrix?.isMatrix4 ||
    !matrix.elements.every(Number.isFinite) ||
    [matrix.elements[3], matrix.elements[7], matrix.elements[11], matrix.elements[15] - 1].some(
      (v) => v !== 0
    )
  ) {
    invalidInput('invalid_pose', path, 'Expected a finite affine local mesh pose', RangeError);
  }
  const point = new THREE.Vector3();
  for (let i = 0; i < (position?.count ?? 0); i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(matrix);
    if (![point.x, point.y, point.z].every(Number.isFinite)) {
      const label = path.startsWith('collider') ? 'collider' : 'display';
      invalidInput(
        'invalid_vertex',
        `${path}.geometry.position[${i}]`,
        `Cannot use nonfinite ${label} vertices in model coordinates`,
        RangeError
      );
    }
  }
  if (index) {
    for (let i = 0; i < index.count; i++) {
      const n = index.getX(i);
      if (!Number.isSafeInteger(n) || n < 0 || n >= (position?.count ?? 0)) {
        invalidInput(
          'invalid_index',
          `${path}.geometry.index[${i}]`,
          'Triangle index is outside the vertex buffer',
          RangeError
        );
      }
    }
  }
}
