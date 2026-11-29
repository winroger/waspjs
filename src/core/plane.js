/** WaspJS — right-handed connection frames. GH counterpart: utilities.py plane_from_data/plane_to_data. */
import * as THREE from 'three';

import { ModelError } from '../contracts/results.js';
import { isRecord } from './transport/records.js';

/**
 * Right-handed orthonormal frame: X cross Y = Z.
 * Local axes are independent of the viewer's camera-up direction.
 */
export class Plane {
  /**
   * Copy the vectors. An orthonormal X/Z pair (within 1e-12) is kept
   * as supplied, with Y = Z cross X; otherwise the frame is orthonormalized from X and
   * the Z direction. Keeping orthonormal input exact makes copies and save/load
   * round trips bit-identical.
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} xAxis
   * @param {THREE.Vector3} zAxis
   * @throws {ModelError} A vector is non-finite, or the axes are zero or collinear
   */
  constructor(origin, xAxis, zAxis) {
    requireFiniteVector(origin, 'origin');
    requireFiniteVector(xAxis, 'xaxis');
    requireFiniteVector(zAxis, 'zaxis');
    if (xAxis.lengthSq() === 0 || zAxis.lengthSq() === 0) {
      throw new ModelError('Invalid plane axes: xaxis and zaxis must be non-zero', 'invalid_plane');
    }
    this.origin = origin.clone();
    if (isOrthonormalPair(xAxis, zAxis)) {
      this.xAxis = xAxis.clone();
      this.zAxis = zAxis.clone();
      this.yAxis = new THREE.Vector3().crossVectors(this.zAxis, this.xAxis);
      return;
    }
    this.xAxis = xAxis.clone().normalize();
    this.zAxis = zAxis.clone().normalize();
    this.yAxis = new THREE.Vector3().crossVectors(this.zAxis, this.xAxis);
    if (this.yAxis.lengthSq() === 0) {
      throw new ModelError('Invalid plane axes: xaxis and zaxis are collinear', 'invalid_plane');
    }
    this.yAxis.normalize();
    // Keep the frame orthonormal when the supplied directions are not unit axes.
    this.zAxis.crossVectors(this.xAxis, this.yAxis).normalize();
  }

  /**
   * Build a right-handed frame from GH X/Y or JavaScript X/Z data.
   *
   * X/Y is authoritative when both are present, as in the GH reader. A redundant
   * Z may agree or be its opposite (a legacy WaspJS convention); the latter is
   * normalized to X cross Y. Other contradictory third axes are rejected.
   * Orthonormal X/Y (within 1e-12) is kept exactly, with the
   * supplied Z when it equals X cross Y within that tolerance, so that
   * `Plane.fromData(plane.toData()).toData()` reproduces the record.
   * GH-Wasp difference: GH ignores redundant Z; JS validates it to detect corrupt
   * mixed-axis payloads while accepting the legacy opposite-Z convention.
   * X/Z-only data uses the supplied normal. Unknown keys are dropped.
   * @param {import('../types/index.js').PlaneData} data
   * @returns {Plane}
   * @throws {ModelError} Coordinates are missing or non-finite, axes are degenerate,
   *   or the redundant Z is unrelated to X/Y
   */
  static fromData(data) {
    if (!isRecord(data))
      throw new ModelError('Expected a serialized frame record', 'invalid_plane');
    const origin = readVector(data.origin, 'origin');
    const xAxis = readVector(data.xaxis, 'xaxis');
    if (data.yaxis === undefined) {
      if (data.zaxis === undefined) {
        throw new ModelError('Invalid plane data: expected yaxis or zaxis', 'invalid_plane');
      }
      return new Plane(origin, xAxis, readVector(data.zaxis, 'zaxis'));
    }
    const yAxis = readVector(data.yaxis, 'yaxis');
    const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis);
    if (zAxis.lengthSq() === 0) {
      throw new ModelError('Invalid plane data: xaxis and yaxis are collinear', 'invalid_plane');
    }
    const suppliedZ = data.zaxis === undefined ? null : readVector(data.zaxis, 'zaxis');
    if (
      suppliedZ &&
      (suppliedZ.lengthSq() === 0 ||
        1 - Math.abs(suppliedZ.clone().normalize().dot(zAxis.clone().normalize())) > 1e-6)
    ) {
      throw new ModelError(
        'Invalid plane data: zaxis must align with the X/Y normal',
        'invalid_plane',
        'zaxis'
      );
    }
    if (isOrthonormalPair(xAxis, yAxis)) {
      const keepsZ = suppliedZ && maxDifference(suppliedZ, zAxis) <= ORTHONORMAL_TOLERANCE;
      return planeFromAxes(origin, xAxis, yAxis, keepsZ ? suppliedZ : zAxis);
    }
    zAxis.normalize();
    return new Plane(origin, xAxis, zAxis);
  }

  /**
   * Serialize the right-handed axes. GH writes origin, X and Y; the redundant Z
   * is written as well and is read back as X cross Y.
   * @returns {import('../types/index.js').PlaneData}
   */
  toData() {
    return {
      origin: this.origin.toArray(),
      xaxis: this.xAxis.toArray(),
      yaxis: this.yAxis.toArray(),
      zaxis: this.zAxis.toArray(),
    };
  }

  /** @returns {Plane} Independent, exact copy of the frame vectors */
  copy() {
    return planeFromAxes(this.origin, this.xAxis, this.yAxis, this.zAxis);
  }

  /**
   * Return a transformed copy; this plane is unchanged. Rotated axes are
   * renormalized only when their length drifts beyond ORTHONORMAL_TOLERANCE, so an
   * identity transform reproduces the frame exactly, like copy().
   * Compatibility limitation: GH parity is measured for rigid transforms only.
   * @param {THREE.Matrix4} matrix
   * @returns {Plane}
   */
  transform(matrix) {
    const plane = this.copy();
    const rotation = new THREE.Matrix4().extractRotation(matrix);
    plane.origin.applyMatrix4(matrix);
    for (const axis of [plane.xAxis, plane.yAxis, plane.zAxis]) {
      axis.applyMatrix4(rotation);
      if (Math.abs(axis.lengthSq() - 1) > ORTHONORMAL_TOLERANCE) axis.normalize();
    }
    return plane;
  }
}

/**
 * Largest deviation from unit length and orthogonality, and between a supplied Z
 * and X cross Y, that is kept without re-orthonormalizing. It admits accumulated
 * rounding of rigid transforms, not hand-authored approximations.
 */
const ORTHONORMAL_TOLERANCE = 1e-12;

function isOrthonormalPair(first, second) {
  return (
    Math.abs(first.lengthSq() - 1) <= ORTHONORMAL_TOLERANCE &&
    Math.abs(second.lengthSq() - 1) <= ORTHONORMAL_TOLERANCE &&
    Math.abs(first.dot(second)) <= ORTHONORMAL_TOLERANCE
  );
}

function maxDifference(first, second) {
  return Math.max(
    Math.abs(first.x - second.x),
    Math.abs(first.y - second.y),
    Math.abs(first.z - second.z)
  );
}

// Build a frame from already orthonormal axes without recomputing any of them.
function planeFromAxes(origin, xAxis, yAxis, zAxis) {
  const plane = Object.create(Plane.prototype);
  plane.origin = origin.clone();
  plane.xAxis = xAxis.clone();
  plane.yAxis = yAxis.clone();
  plane.zAxis = zAxis.clone();
  return plane;
}

function requireFiniteVector(value, name) {
  if (!value || ![value.x, value.y, value.z].every(Number.isFinite)) {
    throw new ModelError(
      `Invalid plane ${name}: expected three finite coordinates`,
      'invalid_plane',
      name
    );
  }
}

function readVector(value, name) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new ModelError(
      `Invalid plane ${name}: expected three finite coordinates`,
      'invalid_plane',
      name
    );
  }
  return new THREE.Vector3().fromArray(value);
}
