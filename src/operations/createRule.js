/** WaspJS — checked directed-rule creation. GH component: Wasp_Rule.py. */
import { Rule } from '../core/rule.js';
import { validateRuleCreation } from '../validation/rules.js';
import { validateOptions, hasErrors } from '../validation/common.js';

/**
 * Check named Part/connection references before constructing a directed Rule.
 * GH-Wasp difference: base definitions are required to reject dangling endpoints.
 * @param {object} options
 * @param {string} options.partA
 * @param {number} options.connectionA
 * @param {string} options.partB
 * @param {number} options.connectionB
 * @param {import('../core/part.js').Part[]} options.parts Base definitions, not placed instances
 * @param {boolean} [options.active=true] Stored metadata, not a placement enable/disable gate
 * @returns {{value: Rule|null, diagnostics: object[]}}
 */
export function createRule(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['partA', 'connectionA', 'partB', 'connectionB', 'parts', 'active'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  const inputs = { ...options, active: options.active ?? true };
  diagnostics.push(...validateRuleCreation(inputs));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  return {
    value: new Rule(
      inputs.partA,
      inputs.connectionA,
      inputs.partB,
      inputs.connectionB,
      inputs.active
    ),
    diagnostics,
  };
}
