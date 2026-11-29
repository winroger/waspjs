/** WaspJS — checked Full/Light import workflow with diagnostics; no file I/O or repair. */
import { isExpectedError } from '../contracts/results.js';
import { Aggregation } from '../core/aggregation.js';
import { validateAggregationData } from '../validation/imports.js';
import { hasErrors, issue, validateOptions } from '../validation/common.js';

/**
 * Import parsed JSON with contextual diagnostics, then reconstruct it with
 * Aggregation.fromData. The data is first checked by validateAggregationData; the
 * reader runs only when that reports no error. The returned value is an ordinary
 * Aggregation; the input data stays unchanged. Format 'core' means Full/Light data.
 * Native values and unknown keys that the readers drop produce warnings.
 * Compatibility limitation: nonempty field, catalog and global_constraints records and
 * a nonzero mode are kept and written back unchanged, with a feature_not_supported
 * warning; compact Save/Load data returns an unsupported_format error. A failure that
 * only reconstruction finds, such as a singular base pose, returns import_failed.
 * @param {object} options
 * @param {'core'} options.format Required explicit selector
 * @param {object} options.data Parsed finite JSON record
 * @returns {import('../types/index.js').WorkflowResult<Aggregation>}
 */
export function importAggregation(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['format', 'data'], diagnostics))
    return { value: null, diagnostics };
  const { format, data } = options;
  if (format === 'compact')
    issue(
      diagnostics,
      'unsupported_format',
      'format',
      'Compact Save/Load data is not supported; export Full or Light data instead'
    );
  else if (format !== 'core')
    issue(diagnostics, 'invalid_format', 'format', 'Choose core (Full/Light) explicitly');
  else diagnostics.push(...validateAggregationData(data));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    return { value: Aggregation.fromData(data), diagnostics };
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    const path = !error.path ? 'data' : `data.${error.path}`;
    issue(diagnostics, 'import_failed', path, error.message);
    return { value: null, diagnostics };
  }
}
