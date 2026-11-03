/** WaspJS — checked explicit core/compact import workflow; no file I/O or application repair. */
import { isExpectedError } from '../contracts/results.js';
import { Aggregation } from '../core/aggregation.js';
import { loadAggregation } from './loadAggregation.js';
import { validateAggregationImport } from '../validation/imports.js';
import { hasErrors, issue, validateOptions } from '../validation/common.js';

/**
 * Import parsed JSON with contextual diagnostics; reconstruction uses the existing loaders.
 * The returned value is an ordinary Aggregation. Original data/external bases stay unchanged.
 * Core means Full/Light, with legacy reader policies; no authoring names or sample caps.
 * Compact needs external baseParts/rules; seed/tolerance apply to that format only.
 * Existing native-value/unknown-model-key losses warn rather than being hidden.
 * @param {object} options
 * @param {'core'|'compact'} options.format Required explicit selector
 * @param {object} options.data Parsed finite JSON record
 * @param {import('../core/part.js').Part[]} [options.baseParts] Required for compact
 * @param {import('../core/rule.js').Rule[]} [options.rules] Required for compact
 * @param {number|null} [options.seed=null] Compact reconstruction seed
 * @param {number} [options.tolerance=0.002] Compact connection-match tolerance in model units
 * @returns {{value: Aggregation|null, diagnostics:object[]}}
 */
export function importAggregation(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['format', 'data', 'baseParts', 'rules', 'seed', 'tolerance'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  if (options.format === 'compact')
    return loadAggregation(
      options.data,
      options.baseParts,
      options.rules,
      options.seed ?? null,
      options.tolerance ?? 0.002
    );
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
