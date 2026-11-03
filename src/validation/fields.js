/**
 * WaspJS — explicit scalar Field authoring checks and allocation policy.
 * GH component counterparts: Field Points, Field and Orient Field; no GH UI/state.
 */
import { Field } from '../core/field.js';
import { assertScalarFieldGrid } from '../core/transport/fieldData.js';
import { assertConnectionPlane } from './connections.js';
import { assertFiniteVector, assertTriangleMesh } from './geometry.js';
import { hasErrors, inputDiagnostic, issue, validateJson } from './common.js';

/** @internal Conservative point-allocation default, configurable by each caller. */
export const DEFAULT_MAX_FIELD_SAMPLES = 1_000_000;

/** @internal Check before grid allocation or copying; this is a sample cap, not byte accounting. */
export function validateFieldBudget(count, maxSamples, diagnostics, path = 'count') {
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 1 || maxSamples > 0xffffffff) {
    issue(
      diagnostics,
      'invalid_sample_limit',
      'maxSamples',
      'Expected a positive safe integer no greater than the JavaScript array limit'
    );
    return;
  }
  if (
    count.length !== 3 ||
    count.some((n) => !Number.isSafeInteger(n) || n < 1) ||
    !Number.isSafeInteger(count[0] * count[1] * count[2])
  ) {
    issue(
      diagnostics,
      'invalid_grid',
      path,
      'Expected positive safe XYZ counts and a safe sample product'
    );
  } else if (count[0] * count[1] * count[2] > maxSamples) {
    issue(
      diagnostics,
      'sample_limit_exceeded',
      path,
      `Grid exceeds the ${maxSamples} sample limit`
    );
  }
}

/** @internal Frame validation is separate from core Plane construction/canonicalization. */
export function validateFieldPlane(plane, path, diagnostics) {
  try {
    assertConnectionPlane(plane, path);
  } catch (error) {
    inputDiagnostic(diagnostics, error);
  }
}

/** @internal Triangle mesh policy reused without requiring watertight solids. */
export function validateFieldBoundaries(boundaries, path, diagnostics, requireBounds = false) {
  if (!Array.isArray(boundaries) || (requireBounds && !boundaries.length)) {
    issue(
      diagnostics,
      'invalid_boundaries',
      path,
      'Expected an array of boundary meshes' + (requireBounds ? ' with at least one mesh' : '')
    );
    return;
  }
  for (let i = 0; i < boundaries.length; i++) {
    try {
      assertTriangleMesh(boundaries[i], `${path}[${i}]`);
      if (requireBounds && !boundaries[i].geometry.getAttribute('position')?.count) {
        issue(
          diagnostics,
          'empty_boundary',
          `${path}[${i}]`,
          'Grid bounds require nonempty vertex buffers'
        );
      }
    } catch (error) {
      inputDiagnostic(diagnostics, error);
    }
  }
}

/** @internal Finite scalar samples only, with explicit sparse-array rejection. */
export function validateFieldValues(values, count, path, diagnostics) {
  if (!Array.isArray(values) || values.length !== count || values.length === 0) {
    issue(
      diagnostics,
      'value_count_mismatch',
      path,
      'Provide exactly one finite scalar per grid point'
    );
    return;
  }
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) {
      issue(
        diagnostics,
        'invalid_scalar',
        `${path}[${i}]`,
        'Expected a finite scalar; tensors are unsupported'
      );
      return;
    }
  }
}

/**
 * Validate publicly editable runtime grids before any workflow copy/transform.
 * Existing samples may be empty but, when present, must retain XYZ nesting.
 * @internal Import names stay valid here; new names are checked by createField.
 */
export function validateRuntimeField(field, path, maxSamples) {
  const diagnostics = [];
  if (!(field instanceof Field)) {
    issue(diagnostics, 'invalid_field', path, 'Expected a runtime scalar Field');
    return diagnostics;
  }
  if (field.isTensorField !== false)
    issue(
      diagnostics,
      'unsupported_tensor',
      `${path}.isTensorField`,
      'Only scalar Fields are supported'
    );
  if (field.name !== null && (typeof field.name !== 'string' || !field.name.length))
    issue(diagnostics, 'invalid_name', `${path}.name`, 'Expected a nonempty name or null');
  const count = [field.xCount, field.yCount, field.zCount];
  validateFieldBudget(count, maxSamples, diagnostics, `${path}.count`);
  validateFieldPlane(field.plane, `${path}.plane`, diagnostics);
  if (hasErrors(diagnostics)) return diagnostics;
  try {
    assertScalarFieldGrid(field.pts, count, field.resolution, field.plane);
    for (let i = 0; i < field.pts.length; i++)
      assertFiniteVector(field.pts[i], `${path}.pts[${i}]`);
  } catch (error) {
    inputDiagnostic(
      diagnostics,
      error,
      error.path?.startsWith(path + '.') ? error.path : `${path}.${error.path ?? 'pts'}`
    );
  }
  validateFieldBoundaries(field.boundaries, `${path}.boundaries`, diagnostics);
  validateJson(field._extraData, `${path}._extraData`, diagnostics);
  const vals = field.vals;
  let valid = Array.isArray(vals);
  if (valid && vals.length) {
    valid = vals.length === count[2];
    for (let z = 0; valid && z < count[2]; z++) {
      valid = Array.isArray(vals[z]) && vals[z].length === count[1];
      for (let y = 0; valid && y < count[1]; y++) {
        valid = Array.isArray(vals[z][y]) && vals[z][y].length === count[0];
        for (let x = 0; valid && x < count[0]; x++) valid = Number.isFinite(vals[z][y][x]);
      }
    }
  }
  if (!valid)
    issue(
      diagnostics,
      'invalid_scalar_grid',
      `${path}.vals`,
      'Expected empty samples or finite scalar values nested as Z/Y/X'
    );
  return diagnostics;
}
