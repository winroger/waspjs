/**
 * WaspJS — explicit input checks for named Part/attribute query workflows.
 * JS-specific diagnostics; GH output formatting and application metadata policy are excluded.
 */
import { Part } from '../core/part.js';
import { issue, validateJson } from './common.js';

/** @internal Exact inspection names are not subject to new-authoring name restrictions. */
function validateNames(names, path, diagnostics) {
  if (!Array.isArray(names)) {
    issue(diagnostics, 'invalid_names', path, 'Expected an array of string names');
    return;
  }
  Array.from(names).forEach((name, i) => {
    if (typeof name !== 'string')
      issue(diagnostics, 'invalid_name', `${path}[${i}]`, 'Expected a string name');
  });
}

/**
 * Validate only the selected value payload, preserving last-match semantics.
 * Unnamed opaque metadata and earlier duplicate payloads are not interpreted.
 * @internal
 */
export function validateAttributeLookup(part, name) {
  const diagnostics = [];
  let attributeIndex = -1,
    matchCount = 0;
  if (typeof name !== 'string')
    issue(diagnostics, 'invalid_name', 'name', 'Expected a string Attribute name');
  if (!(part instanceof Part)) {
    issue(diagnostics, 'invalid_part', 'part', 'Expected a runtime Part or AdvancedPart');
    return { diagnostics, attributeIndex, matchCount };
  }
  if (!Array.isArray(part.attributes)) {
    issue(
      diagnostics,
      'invalid_attributes',
      'part.attributes',
      'Expected a runtime attribute array'
    );
    return { diagnostics, attributeIndex, matchCount };
  }
  if (typeof name === 'string') {
    for (let i = 0; i < part.attributes.length; i++) {
      if (part.attributes[i]?.name === name) {
        attributeIndex = i;
        matchCount++;
      }
    }
  }
  if (attributeIndex >= 0) {
    const values = part.attributes[attributeIndex].values;
    const path = `part.attributes[${attributeIndex}].values`;
    if (!Array.isArray(values))
      issue(
        diagnostics,
        'invalid_attribute_values',
        path,
        'Matching Attribute values must be an array'
      );
    else validateJson(values, path, diagnostics);
  }
  return { diagnostics, attributeIndex, matchCount };
}

/** @internal Empty arrays are valid queries; collection shape and used names must be sound. */
export function validatePartNameFilter(parts, names) {
  const diagnostics = [];
  if (!Array.isArray(parts))
    issue(diagnostics, 'invalid_parts', 'parts', 'Expected an array of runtime Parts');
  else
    Array.from(parts).forEach((part, i) => {
      if (!(part instanceof Part))
        issue(
          diagnostics,
          'invalid_part',
          `parts[${i}]`,
          'Expected a runtime Part or AdvancedPart'
        );
      else if (typeof part.name !== 'string')
        issue(diagnostics, 'invalid_part_name', `parts[${i}].name`, 'Expected a string Part name');
    });
  validateNames(names, 'names', diagnostics);
  return diagnostics;
}

/** @internal Check SmartAttribute query prerequisites before geometric/model evaluation. */
export function validateSmartAttributeQuery(aggregation, ids, tolerance) {
  const diagnostics = [];
  if (
    !aggregation ||
    !Array.isArray(aggregation.aggregatedParts) ||
    typeof aggregation.checkBlockedConnections !== 'function'
  ) {
    issue(
      diagnostics,
      'invalid_aggregation',
      'aggregation',
      'Provide an Aggregation with placed Parts and a blocked-connection query'
    );
  }
  if (!Array.isArray(ids) || !ids.length)
    issue(diagnostics, 'invalid_names', 'ids', 'Provide at least one SmartAttribute name');
  else validateNames(ids, 'ids', diagnostics);
  if (!Number.isFinite(tolerance) || tolerance < 0)
    issue(diagnostics, 'invalid_tolerance', 'tolerance', 'Invalid connection tolerance');
  return diagnostics;
}
