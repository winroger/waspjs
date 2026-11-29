/** WaspJS — frame mapping and positive-rigid guards; JS adapters for Rhino Transform. */
import * as THREE from 'three';

import { ModelError } from '../../contracts/results.js';

/** Column-vector basis of a frame: columns X, Y, Z and the origin as translation. */
function frameMatrix(plane) {
  return new THREE.Matrix4()
    .makeBasis(
      plane.xAxis.clone().normalize(),
      plane.yAxis.clone().normalize(),
      plane.zAxis.clone().normalize()
    )
    .setPosition(plane.origin);
}

/**
 * Calculate a transform that orients sourcePlane to targetPlane.
 * JS adapter for Rhino.Geometry.Transform.PlaneToPlane, called directly by GH
 * aggregation.py; GH-Wasp has no standalone utility for it.
 * Computes targetBasis * inverse(sourceBasis). GH parity is measured for rigid
 * frames, not for general affine transforms.
 * @param {import('../plane.js').Plane} sourcePlane
 * @param {import('../plane.js').Plane} targetPlane
 * @returns {THREE.Matrix4}
 */
export function planeToPlane(sourcePlane, targetPlane) {
  return frameMatrix(targetPlane).multiply(frameMatrix(sourcePlane).invert());
}

/**
 * Map geometry already in a reusable base's pose to a saved cumulative pose.
 * GH-Wasp difference: its readers apply the saved matrix directly to base geometry;
 * JS accounts for transform history on reusable definitions instead of moving twice.
 * This inversion guard does not establish general affine geometry compatibility.
 * @internal
 * @param {THREE.Matrix4} transform Saved instance transformation
 * @param {THREE.Matrix4} baseTransform Reusable definition's cumulative transformation
 * @returns {THREE.Matrix4} transform * inverse(baseTransform), with independent storage
 * @throws {ModelError} A matrix is non-finite or the base has no finite inverse
 */
export function relativeTransform(transform, baseTransform) {
  const isFiniteMatrix = (matrix) => matrix?.isMatrix4 && matrix.elements.every(Number.isFinite);
  if (!isFiniteMatrix(transform) || !isFiniteMatrix(baseTransform))
    throw new ModelError('Reconstruction requires finite Part transforms', 'invalid_transform');
  const determinant = baseTransform.determinant();
  if (!Number.isFinite(determinant) || determinant === 0)
    throw new ModelError('Base Part transform must be invertible', 'invalid_transform');
  const result = transform.clone().multiply(baseTransform.clone().invert());
  if (!isFiniteMatrix(result))
    throw new ModelError('Relative Part transform must be finite', 'invalid_transform');
  return result;
}

/**
 * Check the shared positive-rigid geometry boundary: finite, unit-length basis
 * columns, determinant +1 and an affine bottom row.
 * @internal
 * @param {THREE.Matrix4} transform
 * @param {string} [label='Geometry'] Subject named in the error message
 * @returns {void}
 * @throws {ModelError} The matrix is not a positive rigid transform
 */
export function assertPositiveRigidTransform(transform, label = 'Geometry') {
  const elements = transform?.elements;
  if (
    !elements ||
    elements.length !== 16 ||
    !elements.every(Number.isFinite) ||
    Math.abs(transform.determinant() - 1) > 1e-5 ||
    [0, 4, 8].some(
      (i) => Math.abs(elements[i] ** 2 + elements[i + 1] ** 2 + elements[i + 2] ** 2 - 1) > 1e-5
    ) ||
    [elements[3], elements[7], elements[11], elements[15] - 1].some(
      (value) => Math.abs(value) > 1e-5
    )
  ) {
    throw new ModelError(`${label} currently supports positive rigid transforms only`);
  }
}
