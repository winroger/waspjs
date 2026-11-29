/** WaspJS — matrix JSON conversion. GH counterpart: utilities.py transform_to_data/transform_from_data. */
import * as THREE from 'three';

import { ModelError } from '../../contracts/results.js';
import { isRecord, numberFromData } from './records.js';

// Row-major wire keys M<row><column>; Three.js stores Matrix4 elements column-major.
const MATRIX_KEYS = [0, 1, 2, 3].flatMap((row) => [0, 1, 2, 3].map((column) => `M${row}${column}`));
const elementIndex = (key) => Number(key[2]) * 4 + Number(key[1]);

/**
 * Convert a Matrix4 to the shared M00..M33 record.
 * @param {THREE.Matrix4} matrix
 * @returns {import('../../types/index.js').TransformData}
 */
export function transformToData(matrix) {
  return Object.fromEntries(MATRIX_KEYS.map((key) => [key, matrix.elements[elementIndex(key)]]));
}

/**
 * Rebuild a Matrix4 from an M00..M33 record. GH writes numbers; whole decimal number
 * strings ("1", "-0.5", "2e-3") are also read, as GH float() reads them.
 * @param {import('../../types/index.js').TransformData} data
 * @returns {THREE.Matrix4}
 * @throws {ModelError} invalid_transform when the record is missing or a component
 *   is not a finite number or numeric string (null, booleans, "" and "1abc" are rejected)
 */
export function transformFromData(data) {
  if (!isRecord(data)) throw new ModelError('Expected a transform record', 'invalid_transform');
  const matrix = new THREE.Matrix4();
  for (const key of MATRIX_KEYS)
    matrix.elements[elementIndex(key)] = numberFromData(
      data[key],
      key,
      'invalid_transform',
      'Transform components must be finite numbers'
    );
  return matrix;
}
