/**
 * WaspJS — checked grouped Part selection with input-aligned masks.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Filter Parts by Name.py::main.
 */
import { validatePartNameFilter } from '../validation/queries.js';
import { validateOptions, hasErrors, issue } from '../validation/common.js';

/**
 * Select in requested-name then source order, retaining duplicates and live model references.
 * Each row/parts array/mask is independent; geometry is neither copied nor serialized.
 * GH-Wasp difference: empty collections are valid; named rows replace DataTree output ports.
 * Missing names warn per request row. This does not change Part IDs or aggregation state.
 * @param {object} options
 * @param {import('../core/part.js').Part[]} options.parts Base and/or placed runtime models
 * @param {string[]} options.names Exact case-sensitive names, including legacy/empty names
 * @returns {{value: Array<{name: string, parts: import('../core/part.js').Part[], mask: boolean[]}>|null, diagnostics: object[]}}
 */
export function filterPartsByName(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['parts', 'names'], diagnostics))
    return { value: null, diagnostics };
  const { parts, names } = options;
  diagnostics.push(...validatePartNameFilter(parts, names));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  const value = names.map((name, i) => {
    const matches = [];
    const mask = parts.map((part) => {
      const matched = part.name === name;
      if (matched) matches.push(part);
      return matched;
    });
    if (!matches.length)
      issue(
        diagnostics,
        'part_name_not_found',
        `names[${i}]`,
        `No Part named ${JSON.stringify(name)}`,
        'warning'
      );
    return { name, parts: matches, mask };
  });
  return { value, diagnostics };
}
