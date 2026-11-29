/** WaspJS — rule-generator option checks; JS-specific. */
import { issue } from './common.js';

/**
 * Check rule-generator inputs; directed grammar entries must read 'start>end'.
 * @internal
 * @param {{parts: unknown, selfPart: unknown, selfConnection: unknown, useTypes: unknown, grammar: unknown}} options
 *   Options with GH defaults already applied
 * @returns {Array<{severity: string, code: string, path: string, message: string}>}
 */
export function validateRuleGenerator({ parts, selfPart, selfConnection, useTypes, grammar }) {
  const diagnostics = [];
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    Array.from(parts).some(
      (part) => !part || typeof part.name !== 'string' || !Array.isArray(part.connections)
    )
  ) {
    issue(diagnostics, 'invalid_parts', 'parts', 'Provide Parts with names and connections');
  }
  if (Array.isArray(parts))
    Array.from(parts).forEach((part, index) => {
      if (
        Array.isArray(part?.connections) &&
        Array.from(part.connections).some(
          (connection) =>
            !connection ||
            !Number.isSafeInteger(connection.id) ||
            connection.id < 0 ||
            typeof connection.type !== 'string'
        )
      ) {
        issue(
          diagnostics,
          'invalid_connections',
          `parts[${index}].connections`,
          'Use assigned Connection IDs and string types'
        );
      }
    });
  if ([selfPart, selfConnection, useTypes].some((flag) => typeof flag !== 'boolean'))
    issue(diagnostics, 'invalid_flags', '', 'Rule generator flags must be boolean');
  if (
    !Array.isArray(grammar) ||
    Array.from(grammar).some((entry) => typeof entry !== 'string' || !/^[^>]*>[^>]*$/.test(entry))
  ) {
    issue(
      diagnostics,
      'invalid_grammar',
      'grammar',
      'Expected directed type pairs such as socket>plug'
    );
  }
  return diagnostics;
}
