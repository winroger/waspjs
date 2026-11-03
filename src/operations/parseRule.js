/** WaspJS — strict rule-text authoring. GH component: Wasp_Rule From Text.py. */
import { createRule } from './createRule.js';
import { issue, validateOptions, hasErrors } from '../validation/common.js';

/**
 * Parse the complete part|index_part|index grammar and validate references.
 * Graph-grammar sequences and ambiguous delimiter-containing names are unsupported.
 * @param {object} options
 * @param {string} options.text
 * @param {import('../core/part.js').Part[]} options.parts
 * @param {boolean} [options.active=true]
 * @returns {{value: import('../core/rule.js').Rule|null, diagnostics: object[]}}
 */
export function parseRule(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['text', 'parts', 'active'], diagnostics))
    return { value: null, diagnostics };
  const match =
    typeof options.text === 'string' &&
    /^([^\s|_>]+)\|(\d+)_([^\s|_>]+)\|(\d+)$/.exec(options.text);
  if (!match || match[0] !== options.text)
    issue(
      diagnostics,
      'invalid_rule_text',
      'text',
      'Expected the complete part|index_part|index format'
    );
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  const result = createRule({
    partA: match[1],
    connectionA: Number(match[2]),
    partB: match[3],
    connectionB: Number(match[4]),
    parts: options.parts,
    active: options.active,
  });
  result.diagnostics.forEach((d) => {
    if (/^(part|connection)[AB]$/.test(d.path)) d.path = `text.${d.path}`;
  });
  return result;
}
