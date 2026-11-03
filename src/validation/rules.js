/** WaspJS — explicit directed-rule/reference and generator input checks. */
import { issue } from './common.js';

/** @internal Inspect definition references without requiring geometry construction. */
export function validateRuleCreation({ partA, connectionA, partB, connectionB, parts, active }) {
  const diagnostics = [];
  if (typeof active !== 'boolean')
    issue(diagnostics, 'invalid_active', 'active', 'Expected a boolean active flag');
  if (!Array.isArray(parts) || !parts.length)
    issue(diagnostics, 'invalid_parts', 'parts', 'Provide base Parts for endpoint validation');
  for (const side of ['A', 'B']) {
    const name = side === 'A' ? partA : partB,
      id = side === 'A' ? connectionA : connectionB;
    const validName = typeof name === 'string' && name.length > 0;
    const validId = Number.isSafeInteger(id) && id >= 0;
    if (!validName)
      issue(diagnostics, 'invalid_part_name', `part${side}`, 'Provide an endpoint Part name');
    if (!validId)
      issue(
        diagnostics,
        'invalid_connection_id',
        `connection${side}`,
        'Expected a nonnegative safe integer index'
      );
    // Resolve only after the endpoint prerequisites pass; still inspect the other side.
    if (!validName || !Array.isArray(parts)) continue;
    const matches = parts.filter((part) => part?.name === name);
    if (matches.length !== 1)
      issue(
        diagnostics,
        'unknown_or_ambiguous_part',
        `part${side}`,
        'Endpoint must identify exactly one base Part'
      );
    else if (
      validId &&
      (!Array.isArray(matches[0].connections) || !matches[0].connections.some((c) => c?.id === id))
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

/** @internal Preserve generator signature and directed grammar semantics; fail explicitly on malformed inputs. */
export function validateRuleGenerator(parts, selfPart, selfConnection, useTypes, grammar) {
  const diagnostics = [];
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    Array.from(parts).some((p) => !p || typeof p.name !== 'string' || !Array.isArray(p.connections))
  ) {
    issue(diagnostics, 'invalid_parts', 'parts', 'Provide Parts with names and connections');
  }
  if (Array.isArray(parts))
    Array.from(parts).forEach((part, i) => {
      if (
        Array.isArray(part?.connections) &&
        Array.from(part.connections).some(
          (c) => !c || !Number.isSafeInteger(c.id) || c.id < 0 || typeof c.type !== 'string'
        )
      ) {
        issue(
          diagnostics,
          'invalid_connections',
          `parts[${i}].connections`,
          'Use assigned Connection IDs and string types'
        );
      }
    });
  if ([selfPart, selfConnection, useTypes].some((v) => typeof v !== 'boolean'))
    issue(diagnostics, 'invalid_flags', '', 'Rule generator flags must be boolean');
  if (
    !Array.isArray(grammar) ||
    Array.from(grammar).some((g) => typeof g !== 'string' || !/^[^>]*>[^>]*$/.test(g))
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
