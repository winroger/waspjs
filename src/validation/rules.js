/** WaspJS — directed Rule reference checks and rule-generator option checks; JS-specific. */
import { issue } from './common.js';

/**
 * Check that both endpoints of a directed rule name exactly one base Part and one
 * of its connections, without building geometry.
 * @internal
 * @param {{partA: unknown, connectionA: unknown, partB: unknown, connectionB: unknown, parts: unknown, active: unknown}} reference
 * @returns {Array<{severity: string, code: string, path: string, message: string}>}
 */
export function validateRuleReferences({ partA, connectionA, partB, connectionB, parts, active }) {
  const diagnostics = [];
  if (typeof active !== 'boolean')
    issue(diagnostics, 'invalid_active', 'active', 'Expected a boolean active flag');
  if (!Array.isArray(parts) || !parts.length)
    issue(diagnostics, 'invalid_parts', 'parts', 'Provide base Parts for endpoint validation');
  for (const side of ['A', 'B']) {
    const name = side === 'A' ? partA : partB;
    const connectionId = side === 'A' ? connectionA : connectionB;
    const isValidName = typeof name === 'string' && name.length > 0;
    const isValidId = Number.isSafeInteger(connectionId) && connectionId >= 0;
    if (!isValidName)
      issue(diagnostics, 'invalid_part_name', `part${side}`, 'Provide an endpoint Part name');
    if (!isValidId)
      issue(
        diagnostics,
        'invalid_connection_id',
        `connection${side}`,
        'Expected a nonnegative safe integer index'
      );
    // Resolve only after the endpoint prerequisites pass; still inspect the other side.
    if (!isValidName || !Array.isArray(parts)) continue;
    const matches = parts.filter((part) => part?.name === name);
    if (matches.length !== 1)
      issue(
        diagnostics,
        'unknown_or_ambiguous_part',
        `part${side}`,
        'Endpoint must identify exactly one base Part'
      );
    else if (
      isValidId &&
      (!Array.isArray(matches[0].connections) ||
        !matches[0].connections.some((connection) => connection?.id === connectionId))
    ) {
      issue(
        diagnostics,
        'unknown_connection',
        `connection${side}`,
        'Connection ID does not exist on the base Part'
      );
    }
  }
  return diagnostics;
}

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
