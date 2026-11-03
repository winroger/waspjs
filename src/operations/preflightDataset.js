/** WaspJS — non-mutating runtime producer preflight; no assembly or file construction. */
import { DEFAULT_MAX_FIELD_SAMPLES } from '../validation/fields.js';
import { validateDatasetInputs } from '../validation/datasets.js';
import { hasErrors, validateOptions } from '../validation/common.js';

/**
 * Check reusable runtime definitions before dataset production. New-authoring policy applies.
 * Inputs are inspected afresh without copying display/collider buffers or retaining model references.
 * This is not legacy-record loading, collision validity or placed-graph validation.
 * @param {object} options
 * @param {import('../core/part.js').Part[]} options.parts Nonempty runtime base definitions
 * @param {import('../core/rule.js').Rule[]} [options.rules=[]]
 * @param {import('../core/field.js').Field[]} [options.fields=[]]
 * @param {import('../core/partCatalog.js').PartCatalog|null} [options.catalog=null] Live remaining stock
 * @param {0|1} [options.mode=0]
 * @param {number} [options.tolerance=0.002] Model units, advisory size threshold
 * @param {number} [options.maxFieldSamples=1000000] Per-Field authoring budget
 * @returns {{value: {partCount:number,ruleCount:number,fieldCount:number}|null, diagnostics:object[]}}
 */
export function preflightDataset(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['parts', 'rules', 'fields', 'catalog', 'mode', 'tolerance', 'maxFieldSamples'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  const {
    parts,
    rules = [],
    fields = [],
    catalog = null,
    mode = 0,
    tolerance = 0.002,
    maxFieldSamples = DEFAULT_MAX_FIELD_SAMPLES,
  } = options;
  diagnostics.push(
    ...validateDatasetInputs({ parts, rules, fields, catalog, mode, tolerance, maxFieldSamples })
  );
  return {
    value: hasErrors(diagnostics)
      ? null
      : { partCount: parts.length, ruleCount: rules.length, fieldCount: fields.length },
    diagnostics,
  };
}
