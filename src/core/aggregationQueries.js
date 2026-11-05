/** WaspJS — scoped read-only connection and placement evaluation. Internal Aggregation helpers. */
import { planeToPlane } from './geometry/transforms.js';

// Helper functions
/**
 * Project connection state without mutating it. Shared by global and scoped queries.
 * JS-specific inspection adapter; activeRules, not Rule.active, selects entries.
 * @internal
 * @param {Part[]} parts Placed Parts in query order
 * @returns {Array<{partId: number|string, connectionId: number, plane: import('./plane.js').Plane, type: string, rules: Array}>}
 */
export function collectOpenConnections(parts) {
  const connections = [];
  for (const part of parts) {
    for (const connectionId of part.activeConnections) {
      const connection = part.connections[connectionId];
      connections.push({
        partId: part.id,
        connectionId,
        plane: connection.plane,
        type: connection.type,
        rules: connection.activeRules.map((index) => connection.rulesTable[index]).filter(Boolean),
      });
    }
  }
  return connections;
}

/**
 * Enumerate candidates only in the supplied scope, preserving parent/slot/rule order.
 * Partial GH-Wasp core counterpart: Aggregation.compute_possible_children; JS also
 * filters a requested base Part and reports placement metadata. Existing supported
 * collision/inventory checks remain delegated to the Aggregation instance.
 * @internal
 * @param {Aggregation} aggregation
 * @param {string} partName
 * @param {Part[]} parents Placed Parts to inspect
 * @param {number[]} [connectionIds] Selected slots; omitted means each parent's active slots
 * @returns {Array<{parentPartId: number|string, connectionId: number, partName: string, connectionBId: number, ruleIndex: number, transform: import('three').Matrix4, transformedPart: Part}>}
 */
export function collectValidPlacements(aggregation, partName, parents, connectionIds) {
  if (!Object.hasOwn(aggregation.parts, partName) || !aggregation._catalogAllows(partName))
    return [];
  const basePart = aggregation.parts[partName];
  const placements = [];
  for (const parent of parents) {
    for (const connectionId of connectionIds ?? parent.activeConnections) {
      const connection = parent.connections[connectionId];
      for (const ruleIndex of connection.activeRules) {
        const rule = connection.rulesTable[ruleIndex];
        if (!rule || rule.partB !== partName) continue;
        const startingPlane = basePart.connections[rule.connectionB]?.flipPlane;
        if (!startingPlane) continue;
        const transform = planeToPlane(startingPlane, connection.plane);
        if (!transform) continue;
        const transformedPart = basePart.transform(transform);
        if (!transformedPart) continue;
        if (!aggregation._checkCollision(transformedPart)) {
          placements.push({
            parentPartId: parent.id,
            connectionId,
            partName,
            connectionBId: rule.connectionB,
            ruleIndex,
            transform,
            transformedPart,
          });
        }
      }
    }
  }
  return placements;
}

/** @typedef {import('./aggregation.js').Aggregation} Aggregation */

/** @typedef {import('./part.js').Part} Part */
