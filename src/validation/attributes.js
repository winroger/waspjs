/** WaspJS — explicit Attribute/SmartAttribute authoring checks. */
import { isExpectedError } from '../contracts/results.js';
import * as THREE from 'three';
import { Attribute } from '../core/attributes.js';
import { Connection } from '../core/connection.js';
import { assertConnectionPlane } from './connections.js';
import { assertPlaneDataRecord } from './geometry.js';
import { issue, validateJson, inputDiagnostic } from './common.js';

/** @internal Check serialized frames before prepared Attribute/Connection readers use them. */
function assertAttributePlaneRecords(data, path) {
  if (data.transformable === true && Array.isArray(data.values)) {
    data.values.forEach((record, i) => {
      if (record?.type === 'Plane')
        assertPlaneDataRecord(record.value, `${path}.values[${i}].value`);
    });
  }
  if (data.class_type === 'SmartAttribute' && Array.isArray(data.connections)) {
    data.connections.forEach((connection, i) =>
      assertPlaneDataRecord(connection?.plane, `${path}.connections[${i}].plane`)
    );
  }
}

/** @internal Validate supported typed/opaque attribute records on independent data. */
export function prepareAttributeRecords(attributes, diagnostics) {
  if (!Array.isArray(attributes)) {
    issue(diagnostics, 'invalid_attributes', 'attributes', 'Expected an attribute array');
    return [];
  }
  return Array.from(attributes).map((attribute, i) => {
    const path = `attributes[${i}]`;
    // Detect raw native values before core conversion could omit them.
    if (
      ['Attribute', 'SmartAttribute'].includes(attribute?.class_type) ||
      attribute instanceof Attribute
    ) {
      if (Array.isArray(attribute.values))
        attribute.values.forEach((value, j) => {
          if (value?.type === 'RhinoCommonObject')
            issue(
              diagnostics,
              'unsupported_attribute',
              `${path}.values[${j}]`,
              'Native RhinoCommonObject authoring is unsupported'
            );
        });
    }
    try {
      const data = attribute instanceof Attribute ? attribute.toData() : attribute;
      const before = diagnostics.length;
      validateJson(data, path, diagnostics);
      if (before !== diagnostics.length) return null;
      if (data?.class_type) {
        // Validate declared transformability now, on independent data, not on a later placement.
        assertAttributePlaneRecords(data, path);
        Attribute.fromData(data).transform(new THREE.Matrix4());
      }
      return data;
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      issue(diagnostics, 'invalid_attribute', path, error.message);
      return null;
    }
  });
}

/** @internal Workflow options after defaults; attribute names are not Part-name grammar. */
export function validateAttributeCreation(
  { name, values, transformable, connections, connMask },
  smart = false
) {
  const diagnostics = [];
  if (typeof name !== 'string' || !name.length)
    issue(diagnostics, 'invalid_name', 'name', 'Provide an Attribute name');
  if (!Array.isArray(values) || !values.length)
    issue(diagnostics, 'invalid_values', 'values', 'Provide Attribute values');
  if (typeof transformable !== 'boolean')
    issue(diagnostics, 'invalid_transformable', 'transformable', 'Expected a boolean flag');
  if (Array.isArray(values)) {
    validateJson(values, 'values', diagnostics);
    values.forEach((value, i) => {
      if (value?.type === 'RhinoCommonObject')
        issue(
          diagnostics,
          'unsupported_attribute',
          `values[${i}]`,
          'Native authoring is unsupported'
        );
    });
    if (!diagnostics.length) {
      try {
        assertAttributePlaneRecords({ values, transformable }, 'attribute');
        new Attribute(name, values, transformable).transform(new THREE.Matrix4());
      } catch (error) {
        if (!isExpectedError(error)) throw error;
        inputDiagnostic(diagnostics, error, 'values');
      }
    }
  }
  if (smart) {
    if (!Array.isArray(connections))
      issue(diagnostics, 'invalid_connections', 'connections', 'Expected Connections');
    else
      Array.from(connections).forEach((c, i) => {
        if (!(c instanceof Connection) || !Number.isSafeInteger(c.id) || c.id < 0)
          issue(
            diagnostics,
            'invalid_connection_id',
            `connections[${i}]`,
            'Use a Part Connection with an assigned nonnegative ID'
          );
        else {
          try {
            assertConnectionPlane(c.plane, `connections[${i}].plane`);
          } catch (error) {
            if (!isExpectedError(error)) throw error;
            inputDiagnostic(diagnostics, error);
          }
        }
      });
    if (
      !Array.isArray(connMask) ||
      Array.from(connMask).some((v) => ![-1, 0, 1].includes(v)) ||
      connMask.length !== connections?.length
    ) {
      issue(diagnostics, 'invalid_mask', 'connMask', 'Provide one -1, 0 or 1 mask per Connection');
    } else if (!connMask.length)
      issue(
        diagnostics,
        'empty_smart_data',
        'connMask',
        'No SmartAttribute conditions; consider an Attribute',
        'warning'
      );
  }
  return diagnostics;
}
