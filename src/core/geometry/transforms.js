/** WaspJS — Frame mapping and positive-rigid guards; JS Rhino host adapters. */
import { ModelError } from '../../contracts/results.js';

import * as THREE from 'three';

/**
 * Calculate a transform that orients sourcePlane to targetPlane.
 * JS host-API adapter: Rhino.Geometry.Transform.PlaneToPlane, called directly by
 * src/wasp/core/aggregation.py; no standalone function in GH-Wasp utilities.
 * Computes targetBasis * inverse(sourceBasis); rigid-frame parity is measured in
 * planeCompatibility.test.js, not general affine-transform parity.
 * @param {Plane} sourcePlane
 * @param {Plane} targetPlane
 * @returns {THREE.Matrix4}
 */
export function planeToPlane(sourcePlane, targetPlane) {
  const sourceMatrix = new THREE.Matrix4();
  sourceMatrix.makeBasis(
    sourcePlane.xAxis.clone().normalize(),
    sourcePlane.yAxis.clone().normalize(),
    sourcePlane.zAxis.clone().normalize()
  );
  sourceMatrix.setPosition(sourcePlane.origin.clone());

  const targetMatrix = new THREE.Matrix4();
  targetMatrix.makeBasis(
    targetPlane.xAxis.clone().normalize(),
    targetPlane.yAxis.clone().normalize(),
    targetPlane.zAxis.clone().normalize()
  );
  targetMatrix.setPosition(targetPlane.origin.clone());

  const transformMatrix = new THREE.Matrix4();
  transformMatrix.copy(targetMatrix).multiply(sourceMatrix.invert());

  return transformMatrix;
}

// ==================== Internal JS host-API adapters ====================

/**
 * Map geometry already in a reusable base's pose to a saved cumulative pose.
 * GH-Wasp difference: its readers apply the saved matrix directly to base geometry;
 * JS accounts for transform history on reusable definitions instead of moving twice.
 * This inversion guard does not establish general affine geometry compatibility.
 * @internal
 * @param {THREE.Matrix4} transform Saved instance transformation
 * @param {THREE.Matrix4} baseTransform Reusable definition's cumulative transformation
 * @returns {THREE.Matrix4} transform * inverse(baseTransform), with independent storage
 * @throws {ModelError} A matrix is nonfinite or the base has no finite inverse
 */
export function relativeTransform(transform, baseTransform) {
  const finite = (matrix) => matrix?.isMatrix4 && matrix.elements.every(Number.isFinite);
  if (!finite(transform) || !finite(baseTransform))
    throw new ModelError('Reconstruction requires finite Part transforms', 'invalid_transform');
  const determinant = baseTransform.determinant();
  if (!Number.isFinite(determinant) || determinant === 0)
    throw new ModelError('Base Part transform must be invertible', 'invalid_transform');
  const result = transform.clone().multiply(baseTransform.clone().invert());
  if (!finite(result))
    throw new ModelError('Relative Part transform must be finite', 'invalid_transform');
  return result;
}

/** Validate the shared positive-rigid geometry boundary. JS host adapter. @internal */
export function assertPositiveRigidTransform(transform, label = 'Geometry') {
  const e = transform?.elements;
  if (
    !e ||
    e.length !== 16 ||
    !e.every(Number.isFinite) ||
    Math.abs(transform.determinant() - 1) > 1e-5 ||
    [0, 4, 8].some((i) => Math.abs(e[i] ** 2 + e[i + 1] ** 2 + e[i + 2] ** 2 - 1) > 1e-5) ||
    [e[3], e[7], e[11], e[15] - 1].some((v) => Math.abs(v) > 1e-5)
  ) {
    throw new ModelError(`${label} currently supports positive rigid transforms only`);
  }
}

/** @typedef {import('../plane.js').Plane} Plane */
