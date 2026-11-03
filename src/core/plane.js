/**
 * WaspJS — right-handed connection frames.
 * Upstream reference: src/wasp/utilities/utilities.py (plane_from_data)
 */
import { modelError } from '../contracts/results.js';

import * as THREE from 'three';

/**
 * Right-handed orthonormal frame: X cross Y = Z.
 * Local axes are independent of the viewer's camera-up direction.
 */
export class Plane {
  /**
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} xAxis
   * @param {THREE.Vector3} zAxis
   * @throws {TypeError} A vector contains non-finite coordinates
   * @throws {RangeError} Axes are zero or collinear
   */
  constructor(origin, xAxis, zAxis) {
    requireFiniteVector(origin, 'origin');
    requireFiniteVector(xAxis, 'xaxis');
    requireFiniteVector(zAxis, 'zaxis');
    if (xAxis.lengthSq() === 0 || zAxis.lengthSq() === 0) {
      throw modelError(new RangeError('Invalid plane axes: xaxis and zaxis must be non-zero'));
    }
    this.origin = origin.clone();
    this.xAxis = xAxis.clone().normalize();
    this.zAxis = zAxis.clone().normalize();
    this.yAxis = new THREE.Vector3().crossVectors(this.zAxis, this.xAxis);
    if (this.yAxis.lengthSq() === 0) {
      throw modelError(new RangeError('Invalid plane axes: xaxis and zaxis are collinear'));
    }
    this.yAxis.normalize();
    // Keep the frame orthonormal when the supplied directions are not unit axes.
    this.zAxis.crossVectors(this.xAxis, this.yAxis).normalize();
  }

  /** @returns {Plane} Independent copy of the frame vectors */
  clone() {
    return new Plane(this.origin.clone(), this.xAxis.clone(), this.zAxis.clone());
  }

  /**
   * Return a transformed copy; does not mutate this plane.
   * Compatibility limitation: GH parity is measured for rigid transforms only.
   * @param {THREE.Matrix4} matrix
   * @returns {Plane}
   */
  applyMatrix4onPlane(matrix) {
    let newPlane = this.clone();

    newPlane.origin.applyMatrix4(matrix);
    const rotationMatrix = new THREE.Matrix4().extractRotation(matrix);

    newPlane.xAxis.applyMatrix4(rotationMatrix).normalize();
    newPlane.yAxis.applyMatrix4(rotationMatrix).normalize();
    newPlane.zAxis.applyMatrix4(rotationMatrix).normalize();

    return newPlane;
  }

  /**
   * Serialize the canonical right-handed axes, retaining the existing XYZ fields.
   * Compatibility limitation: old WaspJS readers prioritize Z and reverse Y for
   * this corrected XYZ representation. See REFERENCE.md "Connection frames".
   * @returns {object} Origin and X/Y/Z arrays
   */
  toData() {
    return {
      origin: [this.origin.x, this.origin.y, this.origin.z],
      xaxis: [this.xAxis.x, this.xAxis.y, this.xAxis.z],
      yaxis: [this.yAxis.x, this.yAxis.y, this.yAxis.z],
      zaxis: [this.zAxis.x, this.zAxis.y, this.zAxis.z],
    };
  }

  /**
   * Build a right-handed frame from GH X/Y or JavaScript X/Z data.
   *
   * X/Y is authoritative when both are present, as in the GH reader. A redundant
   * Z may agree or be its opposite (old WaspJS exports); the latter is explicitly
   * normalized to X cross Y. Other contradictory third axes are rejected.
   * GH-Wasp difference: GH ignores redundant Z; JS validates it to detect corrupt
   * mixed-axis payloads while accepting the known legacy opposite-Z convention.
   * X/Z-only data uses the supplied normal with the corrected constructor.
   * @param {object} data Serialized origin and axes
   * @returns {Plane}
   * @throws {TypeError} Required coordinates are missing or non-finite
   * @throws {RangeError} Axes are degenerate or the redundant Z is unrelated
   */
  static fromData(data) {
    const origin = readVector(data.origin, 'origin');
    const xAxis = readVector(data.xaxis, 'xaxis');

    let zAxis;
    if (data.yaxis !== undefined) {
      const yAxis = readVector(data.yaxis, 'yaxis');
      zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis);
      if (zAxis.lengthSq() === 0) {
        throw modelError(new RangeError('Invalid plane data: xaxis and yaxis are collinear'));
      }
      zAxis.normalize();
      if (data.zaxis !== undefined) {
        const suppliedZ = readVector(data.zaxis, 'zaxis');
        if (suppliedZ.lengthSq() === 0 || 1 - Math.abs(suppliedZ.normalize().dot(zAxis)) > 1e-6) {
          throw modelError(
            new RangeError('Invalid plane data: zaxis must align with the X/Y normal')
          );
        }
      }
    } else if (data.zaxis !== undefined) {
      zAxis = readVector(data.zaxis, 'zaxis');
    } else {
      throw modelError(new TypeError('Invalid plane data: expected yaxis or zaxis'));
    }

    return new Plane(origin, xAxis, zAxis);
  }
}

function requireFiniteVector(value, name) {
  if (!value || ![value.x, value.y, value.z].every(Number.isFinite)) {
    throw modelError(new TypeError(`Invalid plane ${name}: expected three finite coordinates`));
  }
}

function readVector(value, name) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw modelError(new TypeError(`Invalid plane ${name}: expected three finite coordinates`));
  }
  return new THREE.Vector3().fromArray(value);
}
