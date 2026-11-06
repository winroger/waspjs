/** WaspJS — advisory connection-alternative analysis; JS-specific authoring workflow. */
import { connectionAlternatives } from '../core/geometry/connectionMapping.js';
import { validateFramePart, validateFrameTolerances } from '../validation/connectionMapping.js';
import { validateOptions, hasErrors } from '../validation/common.js';

/** Suggest coincident same-facing frame groups without changing connection occupancy.
 * @param {{part: import('../core/part.js').Part, units: string, positionTolerance: number, angularTolerance: number}} options
 * @returns {{value: {units: string, groups: object[]}|null, diagnostics: object[]}}
 */
export function analyzeConnectionAlternatives(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['part', 'units', 'positionTolerance', 'angularTolerance'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  validateFramePart(options.part, 'part', diagnostics);
  validateFrameTolerances(options, diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  return {
    value: {
      units: options.units,
      groups: connectionAlternatives(
        options.part,
        options.positionTolerance,
        options.angularTolerance
      ),
    },
    diagnostics,
  };
}
