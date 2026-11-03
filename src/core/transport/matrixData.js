/** WaspJS — Matrix JSON conversion; GH-Wasp transform_to_data/transform_from_data. */
import * as THREE from 'three';

/**
 * Convert a Matrix4 to a plain object representation.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::transform_to_data.
 * JS adaptation: map Three.js column-major storage to the shared M00..M33 fields.
 * @param {THREE.Matrix4} trans
 * @returns {import('../../types/index.js').TransformData}
 */
export function transformToData(trans) {
  const e = trans.elements; // column-major
  return {
    M00: e[0],
    M01: e[4],
    M02: e[8],
    M03: e[12],
    M10: e[1],
    M11: e[5],
    M12: e[9],
    M13: e[13],
    M20: e[2],
    M21: e[6],
    M22: e[10],
    M23: e[14],
    M30: e[3],
    M31: e[7],
    M32: e[11],
    M33: e[15],
  };
}

/**
 * Rebuild a Matrix4 from plain object data.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::transform_from_data.
 * JS adaptation: Matrix4.set accepts row-ordered arguments and stores columns.
 * @param {import('../../types/index.js').TransformData} data
 * @returns {THREE.Matrix4}
 */
export function transformFromData(data) {
  const m = [
    parseFloat(data.M00),
    parseFloat(data.M01),
    parseFloat(data.M02),
    parseFloat(data.M03),
    parseFloat(data.M10),
    parseFloat(data.M11),
    parseFloat(data.M12),
    parseFloat(data.M13),
    parseFloat(data.M20),
    parseFloat(data.M21),
    parseFloat(data.M22),
    parseFloat(data.M23),
    parseFloat(data.M30),
    parseFloat(data.M31),
    parseFloat(data.M32),
    parseFloat(data.M33),
  ];

  const matrix = new THREE.Matrix4();
  matrix.set(
    m[0],
    m[1],
    m[2],
    m[3],
    m[4],
    m[5],
    m[6],
    m[7],
    m[8],
    m[9],
    m[10],
    m[11],
    m[12],
    m[13],
    m[14],
    m[15]
  );

  return matrix;
}
