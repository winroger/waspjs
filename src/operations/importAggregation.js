/** WaspJS — checked explicit Full/Light import workflow; no file I/O or application repair. */
import { isExpectedError } from '../contracts/results.js';
import { Aggregation } from '../core/aggregation.js';
import { validateAggregationImport } from '../validation/imports.js';
import { hasErrors, issue, validateOptions } from '../validation/common.js';

/**
 * Import parsed JSON with contextual diagnostics; reconstruction uses the existing reader.
 * The returned value is an ordinary Aggregation. Original data stays unchanged.
 * Core means Full/Light, with legacy reader policies; no authoring names or sample caps.
 * Existing native-value/unknown-model-key losses warn rather than being hidden.
 * Compatibility limitation: nonempty field, catalog and global_constraints records and
 * a nonzero mode are kept and written back unchanged, with a feature_not_supported
 * warning; compact Save/Load data returns an unsupported_format error.
 * @param {object} options
 * @param {'core'} options.format Required explicit selector
 * @param {object} options.data Parsed finite JSON record
 * @returns {import('../types/index.js').WorkflowResult<Aggregation>}
 */
export function importAggregation(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['format', 'data'], diagnostics))
    return { value: null, diagnostics };
  diagnostics.push(...validateAggregationImport(options));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const value = Aggregation.fromData(options.data);
    return { value, diagnostics };
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    issue(diagnostics, 'import_failed', 'data', error.message);
    return { value: null, diagnostics };
  }
}
