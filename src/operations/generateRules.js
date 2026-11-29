/** WaspJS — directed rule generation. GH counterpart: src/ghComp/Wasp_Rules Generator.py. */
import { Rule } from '../core/rule.js';
import { validateRuleGenerator } from '../validation/rules.js';
import { hasErrors, validateOptions } from '../validation/common.js';

const generatorOptions = ['parts', 'selfPart', 'selfConnection', 'useTypes', 'grammar'];

/**
 * Generate directed compatibility rules for the supplied base Parts, as the GH
 * Rules Generator component does without its Grasshopper UI. Self-connection means
 * equal connection IDs, including across different Parts, as in the component.
 * Omitted and null flags take the GH defaults. A nonempty grammar replaces the
 * type check: each 'start>end' entry pairs start-type with end-type connections.
 * @param {object} options
 * @param {import('../core/part.js').Part[]} options.parts
 * @param {boolean|null} [options.selfPart=true] Allow rules between Parts of the same name
 * @param {boolean|null} [options.selfConnection=true] Allow rules between equal connection IDs
 * @param {boolean|null} [options.useTypes=false] Pair only equal connection types
 * @param {string[]} [options.grammar=[]] Directed type pairs such as 'x>y'
 * @returns {import('../types/index.js').WorkflowResult<Rule[]>} Rules, or null with diagnostics
 */
export function generateRules(options) {
  const diagnostics = [];
  if (!validateOptions(options, generatorOptions, diagnostics)) return { value: null, diagnostics };
  const settings = {
    parts: options.parts,
    selfPart: options.selfPart ?? true,
    selfConnection: options.selfConnection ?? true,
    useTypes: options.useTypes ?? false,
    grammar: options.grammar ?? [],
  };
  for (const diagnostic of validateRuleGenerator(settings)) diagnostics.push(diagnostic);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  const { parts, selfPart, selfConnection, useTypes, grammar } = settings;
  // Without a grammar, one pass with no type pair; useTypes then decides the match.
  const typePairs = grammar.length ? grammar.map((entry) => entry.split('>')) : [null];
  const rules = [];
  for (const typePair of typePairs)
    for (const part of parts)
      for (const connection of part.connections) {
        if (typePair && connection.type !== typePair[0]) continue;
        for (const otherPart of parts) {
          if (!selfPart && part.name === otherPart.name) continue;
          for (const otherConnection of otherPart.connections) {
            const isTypeMatch = typePair
              ? otherConnection.type === typePair[1]
              : !useTypes || connection.type === otherConnection.type;
            if (!isTypeMatch || (!selfConnection && connection.id === otherConnection.id)) continue;
            rules.push(new Rule(part.name, connection.id, otherPart.name, otherConnection.id));
          }
        }
      }
  return { value: rules, diagnostics };
}
