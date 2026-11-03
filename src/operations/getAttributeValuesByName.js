/**
 * WaspJS — checked named Attribute value snapshots.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Get Attribute by Name.py::main.
 */
import { validateAttributeLookup } from '../validation/queries.js';
import { validateOptions, hasErrors, issue } from '../validation/common.js';

/**
 * Return an independent JSON snapshot of the last exact name match, as in GH.
 * Duplicate matches warn; missing and present-but-empty values are distinct.
 * GH-Wasp difference: explicit found/matchCount and copied values; no GH output ports.
 * No class filtering, type conversion, omission or geometry transformation is performed.
 * @param {object} options
 * @param {import('../core/part.js').Part|import('../core/part.js').AdvancedPart} options.part Runtime model
 * @param {string} options.name Exact name; legacy/empty names are allowed
 * @returns {{value: {found: boolean, matchCount: number, values: unknown[]}|null, diagnostics: object[]}}
 */
export function getAttributeValuesByName(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['part', 'name'], diagnostics)) return { value: null, diagnostics };
  const { part, name } = options;
  const checked = validateAttributeLookup(part, name);
  diagnostics.push(...checked.diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  const { attributeIndex, matchCount } = checked;
  if (attributeIndex < 0) {
    issue(
      diagnostics,
      'attribute_not_found',
      'name',
      `No Attribute named ${JSON.stringify(name)}`,
      'warning'
    );
    return { value: { found: false, matchCount: 0, values: [] }, diagnostics };
  }
  if (matchCount > 1)
    issue(
      diagnostics,
      'duplicate_attribute',
      'part.attributes',
      'Multiple Attributes match; using the last match',
      'warning'
    );
  try {
    return {
      value: {
        found: true,
        matchCount,
        values: globalThis.structuredClone(part.attributes[attributeIndex].values),
      },
      diagnostics,
    };
  } catch (error) {
    issue(diagnostics, 'query_failed', `part.attributes[${attributeIndex}].values`, error.message);
    return { value: null, diagnostics };
  }
}
