/** WaspJS — checked frame-based orientation. GH component: Wasp_Orient Field.py. */
import { planeToPlane } from '../core/geometry/transforms.js';
import {
  DEFAULT_MAX_FIELD_SAMPLES,
  validateFieldPlane,
  validateRuntimeField,
} from '../validation/fields.js';
import { hasErrors, inputDiagnostic, validateOptions } from '../validation/common.js';

/**
 * Map the Field's grid frame to targetPlane using a positive rigid transform.
 * Independent geometry/metadata, unchanged scalar samples/spacing, no remasking.
 * GH-Wasp difference: no diagonal-sign heuristic for normal flipping; both frames
 * must be canonical right-handed planes. Empty scalar grids can also be oriented.
 * @param {object} options
 * @param {import('../core/field.js').Field} options.field
 * @param {import('../core/plane.js').Plane} options.targetPlane
 * @param {number} [options.maxSamples=1000000] Copy allocation cap
 * @returns {{value: import('../core/field.js').Field|null, diagnostics: object[]}}
 */
export function orientField(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['field', 'targetPlane', 'maxSamples'], diagnostics))
    return { value: null, diagnostics };
  const { field, targetPlane, maxSamples = DEFAULT_MAX_FIELD_SAMPLES } = options;
  diagnostics.push(...validateRuntimeField(field, 'field', maxSamples));
  validateFieldPlane(targetPlane, 'targetPlane', diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const value = field.transform(planeToPlane(field.plane, targetPlane));
    diagnostics.push(...validateRuntimeField(value, 'result', maxSamples));
    return { value: hasErrors(diagnostics) ? null : value, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
