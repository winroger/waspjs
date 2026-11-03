/**
 * WaspJS — explicit connection/frame checks for standard creation workflows.
 * GH-Wasp component reference: Wasp_Connection From Plane.py; no GH UI is included.
 */
import { Plane } from '../core/plane.js';
import { assertFrame, invalidInput } from './geometry.js';
import { issue, validateName, inputDiagnostic } from './common.js';

/** @internal Check prepared frame requirements without constructing a model. */
export function assertConnectionPlane(plane, path = 'plane') {
  if (!(plane instanceof Plane)) invalidInput('invalid_plane', path, 'Expected a WaspJS Plane');
  assertFrame(plane, path);
}

/** @internal Validate the whole batch; defaults are supplied by the Operation. */
export function validateConnectionsFromPlanes(planes, types) {
  const diagnostics = [];
  if (!Array.isArray(planes) || planes.length === 0) {
    issue(diagnostics, 'invalid_planes', 'planes', 'Provide at least one Plane');
  } else
    Array.from(planes).forEach((plane, i) => {
      try {
        assertConnectionPlane(plane, `planes[${i}]`);
      } catch (error) {
        inputDiagnostic(diagnostics, error);
      }
    });
  if (!Array.isArray(types))
    issue(diagnostics, 'invalid_types', 'types', 'Expected an array of connection types');
  else {
    Array.from(types).forEach((type, i) => validateName(type, `types[${i}]`, diagnostics, true));
    if (Array.isArray(planes) && types.length > 1 && types.length !== planes.length) {
      issue(
        diagnostics,
        'type_count_mismatch',
        'types',
        'Provide no types, one type, or one type per Plane'
      );
    }
  }
  return diagnostics;
}
