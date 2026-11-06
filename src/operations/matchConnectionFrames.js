/** WaspJS — checked explicit/unique authored-frame correspondence; JS-specific workflow. */
import { connectionMapping } from '../core/geometry/connectionMapping.js';
import { validateFramePart, validateFrameTolerances } from '../validation/connectionMapping.js';
import { validateOptions, hasErrors, inputDiagnostic, issue } from '../validation/common.js';

/** Map source connection IDs to target IDs. Inference compares authored axes/types, not dimensions.
 * Explicit maps can represent deliberate dimensional changes; ambiguity is never guessed.
 * @param {{source: import('../core/part.js').Part, target: import('../core/part.js').Part, units: string,
 * angularTolerance: number, mapping?: Map<number,number>, allowTypeChange?: boolean}} options
 * @returns {{value: Map<number,number>|null, diagnostics: object[]}}
 */
export function matchConnectionFrames(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['source', 'target', 'units', 'angularTolerance', 'mapping', 'allowTypeChange'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  validateFramePart(options.source, 'source', diagnostics);
  validateFramePart(options.target, 'target', diagnostics);
  validateFrameTolerances(options, diagnostics, false);
  if (options.allowTypeChange !== undefined && typeof options.allowTypeChange !== 'boolean')
    issue(diagnostics, 'invalid_boolean', 'allowTypeChange', 'Expected a boolean');
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    return {
      value: connectionMapping(
        options.source,
        options.target,
        options.mapping ?? null,
        options.angularTolerance,
        options.allowTypeChange ?? false
      ),
      diagnostics,
    };
  } catch (error) {
    inputDiagnostic(diagnostics, error, 'mapping');
    return { value: null, diagnostics };
  }
}
