/** WaspJS — rule-driven placement, ID allocation and collision gating. GH counterpart: src/wasp/core/aggregation.py. */
import { ModelError, failure, success } from '../contracts/results.js';
import { placementBlocked } from './geometry/placementCollision.js';
import { planeToPlane } from './geometry/transforms.js';
import { attempt } from './aggregationResults.js';
import { connectParts, findPlacedPart } from './aggregationState.js';
import { findActiveRule } from './ruleIndex.js';

/**
 * Place the first Part by base definition name, without a collision check.
 * @internal
 * @param {Aggregation} aggregation
 * @param {string} partName
 * @returns {import('../types/index.js').WorkflowResult<Part>}
 */
export function placeFirst(aggregation, partName) {
  return attempt(() => {
    if (aggregation.aggregatedParts.length > 0)
      return failure('not_empty', 'Aggregation is not empty');
    if (!Object.hasOwn(aggregation.parts, partName))
      return failure('unknown_part', `Part "${partName}" has no base definition`);
    if (!aggregation._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
    return success(aggregation._registerPart(aggregation.parts[partName].copy()));
  });
}

/**
 * Place a base definition at one open connection through an active rule.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} parentPartId
 * @param {number} connectionId Open connection index on the parent
 * @param {string} partName Base definition name
 * @param {number} connectionBId Connection index on the new Part
 * @returns {import('../types/index.js').WorkflowResult<Part>}
 */
export function placeAtConnection(
  aggregation,
  parentPartId,
  connectionId,
  partName,
  connectionBId
) {
  return attempt(() => {
    const parent = findPlacedPart(aggregation, parentPartId);
    if (!parent) return failure('unknown_parent', 'Parent part not found');
    if (!parent.activeConnections.includes(connectionId))
      return failure('inactive_connection', 'Connection is not active on parent');
    if (!Object.hasOwn(aggregation.parts, partName))
      return failure('unknown_part', `Part "${partName}" has no base definition`);
    const basePart = aggregation.parts[partName];
    if (!findActiveRule(parent.connections[connectionId], partName, connectionBId))
      return failure('no_matching_rule', 'No matching rule for this placement');
    // A rule can name a connection that its base Part does not have.
    if (!basePart.connections[connectionBId])
      return failure(
        'unknown_connection',
        `Part "${partName}" has no connection ${connectionBId}`,
        'connectionBId'
      );
    if (!aggregation._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
    const transform = planeToPlane(
      basePart.connections[connectionBId].flipPlane,
      parent.connections[connectionId].plane
    );
    const part = basePart.transform(transform);
    if (aggregation._checkCollision(part)) return failure('collision', 'Collision detected');
    return success(aggregation._registerPart(part, parent, connectionId, connectionBId));
  });
}

/**
 * Commit one prepared Part: ID, parent joint, slot occupancy and graph. Shared by
 * every placement strategy through Aggregation._registerPart.
 * @internal
 * @param {Aggregation} aggregation
 * @param {Part} part Prepared Part in its placed pose
 * @param {Part|null} parent
 * @param {number|null} connectionId Slot on the parent
 * @param {number|null} childConnectionId Slot on the new Part
 * @returns {Part}
 * @throws {ModelError} id_exhausted
 */
export function registerPart(aggregation, part, parent, connectionId, childConnectionId) {
  if (!aggregation._canAllocateId())
    throw new ModelError('Part ID range exhausted', 'id_exhausted');
  part.resetPart(currentRuleIndex(aggregation));
  part.id = aggregation._nextId++;
  if (parent) connectParts(parent, connectionId, part, childConnectionId);
  aggregation.aggregatedParts.push(part);
  aggregation.graph.addNode(part.id);
  if (parent) aggregation.graph.addEdge(parent.id, part.id, connectionId, childConnectionId);
  return part;
}

/**
 * Run a library-only action, such as a growth batch or a staged edit, with the
 * rules array checked against its RuleIndex once instead of once per registered
 * Part. Only library code may run inside, so the array cannot change meanwhile; a
 * nested call on the same rules reuses the outer index.
 * @internal
 * @template T
 * @param {Aggregation} aggregation
 * @param {() => T} action
 * @returns {T}
 */
export function withRuleIndex(aggregation, action) {
  const outer = aggregation._batchRuleIndex;
  if (outer?.rules === aggregation.rules) return action();
  aggregation._batchRuleIndex = { rules: aggregation.rules, index: aggregation.ruleIndex };
  try {
    return action();
  } finally {
    aggregation._batchRuleIndex = outer;
  }
}

/**
 * The RuleIndex for rule tables: the one checked by withRuleIndex while it runs on
 * the same rules array, otherwise aggregation.ruleIndex.
 * @internal
 * @param {Aggregation} aggregation
 * @returns {import('./ruleIndex.js').RuleIndex}
 */
export function currentRuleIndex(aggregation) {
  const batch = aggregation._batchRuleIndex;
  return batch?.rules === aggregation.rules ? batch.index : aggregation.ruleIndex;
}

/**
 * Check a candidate's primary collider against every placed Part, as in GH mode 0.
 * GH-Wasp difference: the JS surface-only contract has no GH center-overlap gate.
 * Every collider is tested, since JS dim comes from display geometry and is not a
 * safe radius for off-center or larger collider meshes. coll_check=false or the
 * 'off' collision policy skips it.
 * @internal
 * @param {Aggregation} aggregation
 * @param {Part|{collider: import('./collider.js').Collider, geo: import('three').Mesh}} candidate
 *   A placed Part, or a placement probe with the same collider and display mesh
 * @param {object} [obstacles] Obstacle cache of aggregatedParts for one query
 * @returns {boolean} True when blocked
 */
export function checkCollision(aggregation, candidate, obstacles) {
  return (
    aggregation.collisionCheck &&
    aggregation.collisionPolicy === 'enforce' &&
    placementBlocked(candidate, aggregation.aggregatedParts, obstacles)
  );
}

/** @import { Aggregation } from './aggregation.js' */

/** @import { Part } from './part.js' */
