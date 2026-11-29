/** WaspJS — typed Attribute value placement. GH counterpart: attributes.py Attribute.transform. */
import * as THREE from 'three';

import { ModelError } from '../../contracts/results.js';
import { Plane } from '../plane.js';
import { assertPositiveRigidTransform } from './transforms.js';

const TRANSFORMABLE_TYPES = ['Point', 'Line', 'Plane', 'Mesh'];

/**
 * Transform a typed GH JSON geometry value without changing its source record.
 * JS adapter for the Rhino geometry copy/Transform in GH Attribute.transform;
 * static or unknown payloads are not inferred.
 * @internal
 * @param {import('../../types/index.js').AttributeValueData} record
 * @param {THREE.Matrix4} matrix Positive rigid placement in model units
 * @returns {import('../../types/index.js').AttributeValueData}
 * @throws {ModelError} The value type, payload or matrix is outside the supported contract
 */
export function transformAttributeValue(record, matrix) {
  if (!record || record.valid !== true || !TRANSFORMABLE_TYPES.includes(record.type)) {
    throw new ModelError(
      `Unsupported transformable attribute value: ${record?.type ?? 'untyped/invalid'}`
    );
  }
  assertPositiveRigidTransform(matrix, 'Attribute geometry');
  const { type, value } = record;
  if (type !== 'Point' && (!value || typeof value !== 'object' || Array.isArray(value)))
    throw new ModelError(`Invalid attribute ${type} payload`, 'invalid_attribute_value');
  const result = globalThis.structuredClone(record);
  const point = (coordinates) => {
    if (
      !Array.isArray(coordinates) ||
      coordinates.length !== 3 ||
      ![0, 1, 2].every((i) => Number.isFinite(coordinates[i]))
    ) {
      throw new ModelError('Invalid attribute point coordinates');
    }
    return new THREE.Vector3(...coordinates).applyMatrix4(matrix).toArray();
  };
  if (type === 'Point') {
    result.value = point(value);
  } else if (type === 'Line') {
    result.value.from = point(value.from);
    result.value.to = point(value.to);
  } else if (type === 'Plane') {
    result.value = { ...result.value, ...Plane.fromData(value).transform(matrix).toData() };
    if (!Object.hasOwn(value, 'zaxis')) delete result.value.zaxis;
  } else {
    if (!Array.isArray(value.vertices) || !Array.isArray(value.faces)) {
      throw new ModelError('Invalid attribute mesh data');
    }
    result.value.vertices = value.vertices.map(point);
  }
  return result;
}
