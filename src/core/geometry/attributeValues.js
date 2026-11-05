/** WaspJS — Typed Attribute geometry transformation; JS adapter for GH attributes.py. */
import { ModelError } from '../../contracts/results.js';

import * as THREE from 'three';
import { Plane } from '../plane.js';
import { assertPositiveRigidTransform } from './transforms.js';

/**
 * Transform a typed GH JSON geometry value without changing its source record.
 * JS host-API adapter: Rhino geometry copy/Transform in attributes.py::Attribute.
 * This is not an original Python utility. Static/unknown payloads are not inferred.
 * @internal Not exported from the public package entry point.
 * @param {import('../../types/index.js').AttributeValueData} record
 * @param {THREE.Matrix4} transform Positive rigid placement in model units
 * @returns {import('../../types/index.js').AttributeValueData}
 */
export function transformAttributeValue(record, transform) {
  if (
    !record ||
    record.valid !== true ||
    !['Point', 'Line', 'Plane', 'Mesh'].includes(record.type)
  ) {
    throw new ModelError(
      `Unsupported transformable attribute value: ${record?.type ?? 'untyped/invalid'}`
    );
  }
  assertPositiveRigidTransform(transform, 'Attribute geometry');
  if (
    record.type !== 'Point' &&
    (!record.value || typeof record.value !== 'object' || Array.isArray(record.value))
  )
    throw new ModelError(`Invalid attribute ${record.type} payload`, 'invalid_attribute_value');
  const result = globalThis.structuredClone(record);
  const point = (values) => {
    if (
      !Array.isArray(values) ||
      values.length !== 3 ||
      ![0, 1, 2].every((i) => Number.isFinite(values[i]))
    ) {
      throw new ModelError('Invalid attribute point coordinates');
    }
    return new THREE.Vector3(...values).applyMatrix4(transform).toArray();
  };
  if (record.type === 'Point') result.value = point(record.value);
  else if (record.type === 'Line') {
    result.value.from = point(record.value.from);
    result.value.to = point(record.value.to);
  } else if (record.type === 'Plane') {
    const placed = Plane.fromData(record.value).applyMatrix4onPlane(transform).toData();
    result.value = { ...result.value, ...placed };
    if (!Object.hasOwn(record.value, 'zaxis')) delete result.value.zaxis;
  } else {
    if (!Array.isArray(record.value?.vertices) || !Array.isArray(record.value?.faces)) {
      throw new ModelError('Invalid attribute mesh data');
    }
    result.value.vertices = record.value.vertices.map(point);
  }
  return result;
}
