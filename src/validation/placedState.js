/** WaspJS — placed-state diagnostics for a runtime Aggregation; JS-specific checks. */
import { checkPlacedState } from '../core/aggregationState.js';
import { issue } from './common.js';

/**
 * Check the placed-state invariants that Aggregation.fromData and assembly editing
 * enforce, and report every inconsistency instead of throwing at the first: unique
 * valid IDs, valid open slots, consistent parent/children links and graph edges,
 * each slot occupied at most once, and an acyclic hierarchy. Useful after an app
 * changed aggregatedParts or graph directly. Nothing is changed.
 * @param {import('../core/aggregation.js').Aggregation} aggregation
 * @returns {import('../types/index.js').Diagnostic[]} Errors with aggregatedParts[i]
 *   or graph paths; empty when the state is consistent
 */
export function validatePlacedState(aggregation) {
  const diagnostics = [];
  checkPlacedState(
    aggregation.aggregatedParts,
    aggregation.graph.graphDictionary,
    (code, message, index, field) =>
      issue(diagnostics, code, index < 0 ? field : `aggregatedParts[${index}].${field}`, message)
  );
  return diagnostics;
}
