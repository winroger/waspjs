/** WaspJS — checked scalar population. GH component: Wasp_Field.py. */
import {
  DEFAULT_MAX_FIELD_SAMPLES,
  validateFieldValues,
  validateRuntimeField,
} from '../validation/fields.js';
import {
  hasErrors,
  inputDiagnostic,
  issue,
  validateName,
  validateOptions,
} from '../validation/common.js';

/**
 * Populate an independent grid copy; preserve geometry, frame and unknown metadata.
 * Existing template samples may be replaced. Supplied scalar samples are used unchanged.
 * Compatibility limitation: unlike GH's component, boundary remasking is not available.
 * Boundaries warn; baked zeros are retained and do not become hard constraints.
 * @param {object} options
 * @param {import('../core/field.js').Field} options.grid Runtime scalar grid template
 * @param {number[]} options.values One finite scalar per point, X-fastest
 * @param {string|null} [options.name='field'] New authoring name
 * @param {boolean} [options.useBoundaries=false] True is explicitly unsupported
 * @param {number} [options.maxSamples=1000000] Copy allocation cap
 * @returns {{value: import('../core/field.js').Field|null, diagnostics: object[]}}
 */
export function createField(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['grid', 'values', 'name', 'useBoundaries', 'maxSamples'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  const { grid, values, useBoundaries = false, maxSamples = DEFAULT_MAX_FIELD_SAMPLES } = options;
  const name = options.name ?? 'field';
  validateName(name, 'name', diagnostics);
  if (typeof useBoundaries !== 'boolean')
    issue(diagnostics, 'invalid_boundary_flag', 'useBoundaries', 'Expected a boolean');
  else if (useBoundaries)
    issue(
      diagnostics,
      'unsupported_remasking',
      'useBoundaries',
      'Boundary remasking is not implemented; supply baked scalar samples'
    );
  diagnostics.push(...validateRuntimeField(grid, 'grid', maxSamples));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  validateFieldValues(values, grid.pts.length, 'values', diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const value = grid.copy();
    value.name = name;
    value.setValues(values);
    if (grid.boundaries.length)
      issue(
        diagnostics,
        'boundaries_not_remasked',
        'values',
        'Samples are used unchanged; boundary meshes are retained without remasking',
        'warning'
      );
    return { value, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
