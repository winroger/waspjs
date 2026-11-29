/** WaspJS — read-only Aggregation queries. GH counterpart: src/wasp/core/aggregation.py. */
import { ModelError } from '../contracts/results.js';
import { copyMesh } from './geometry/meshes.js';
import { distanceToMesh } from './geometry/collision.js';
import { placementBlocked } from './geometry/placementCollision.js';
import { planeToPlane } from './geometry/transforms.js';
import { Graph } from './graph.js';
import { descendantIds, findPlacedPart, placedPart } from './aggregationState.js';

/**
 * Project open connection slots without changing them. activeRules, not
 * Rule.active, selects the listed rules.
 * @internal
 * @param {Part[]} parts Placed Parts in query order
 * @returns {OpenConnection[]}
 */
export function collectOpenConnections(parts) {
  const openConnections = [];
  for (const part of parts) {
    for (const connectionId of part.activeConnections) {
      const connection = part.connections[connectionId];
      openConnections.push({
        partId: part.id,
        connectionId,
        plane: connection.plane,
        type: connection.type,
        rules: connection.activeRules.map((index) => connection.rulesTable[index]).filter(Boolean),
      });
    }
  }
  return openConnections;
}

/**
 * Enumerate collision-free candidates in the supplied scope, in parent, slot and
 * rule order. Partial GH counterpart: Aggregation.compute_possible_children; JS
 * also filters by base Part and reports placement metadata.
 * Each candidate's transformedPart is built on first access and then kept. The
 * collision check receives a probe with the transformed collider and a lazily
 * transformed display mesh, which is all Aggregation._checkCollision reads.
 * @internal
 * @param {Aggregation} aggregation
 * @param {string} partName Base definition name
 * @param {Part[]} parents Placed Parts to inspect
 * @param {number[]} [connectionIds] Selected slots; omitted means each parent's open slots
 * @returns {PlacementOption[]}
 */
export function collectValidPlacements(aggregation, partName, parents, connectionIds) {
  if (!Object.hasOwn(aggregation.parts, partName)) return [];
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
        if (aggregation._checkCollision(collisionProbe(basePart, transform))) continue;
        let transformedPart = null;
        placements.push({
          parentPartId: parent.id,
          connectionId,
          partName,
          connectionBId: rule.connectionB,
          ruleIndex,
          transform,
          get transformedPart() {
            return (transformedPart ??= basePart.transform(transform));
          },
        });
      }
    }
  }
  return placements;
}

/**
 * Collision stand-in for basePart.transform(transform). It builds the same transformed
 * collider and display mesh, each only when the collision check reads it.
 */
function collisionProbe(basePart, transform) {
  let collider = null;
  let geo = null;
  return {
    get collider() {
      return (collider ??= basePart.collider.transform(transform));
    },
    get geo() {
      if (!geo) {
        geo = copyMesh(basePart.geo);
        geo.applyMatrix4(transform);
      }
      return geo;
    },
  };
}

/**
 * Report pairwise collider blockage in either direction without changing
 * collision enforcement.
 * @internal
 * @param {Aggregation} aggregation
 * @returns {Array<{firstId: number|string, secondId: number|string, firstBlocked: boolean, secondBlocked: boolean}>}
 */
export function collisionReport(aggregation) {
  const report = [];
  const parts = aggregation.aggregatedParts;
  for (const [index, first] of parts.entries()) {
    for (const second of parts.slice(index + 1)) {
      const firstBlocked = placementBlocked(first, [second]);
      const secondBlocked = placementBlocked(second, [first]);
      if (firstBlocked || secondBlocked)
        report.push({ firstId: first.id, secondId: second.id, firstBlocked, secondBlocked });
    }
  }
  return report;
}

/**
 * Free connection indices of a placed Part; see Aggregation.checkBlockedConnections.
 * @internal
 * @param {Aggregation} aggregation
 * @param {Part} part
 * @param {boolean} connectionsOnly
 * @param {Graph|null} customGraph
 * @param {number} tolerance
 * @returns {number[]}
 * @throws {ModelError} Invalid flag, tolerance, graph or connection origin
 */
export function freeConnections(aggregation, part, connectionsOnly, customGraph, tolerance) {
  if (typeof connectionsOnly !== 'boolean')
    throw new ModelError('Expected a boolean connectionsOnly flag');
  if (!Number.isFinite(tolerance) || tolerance < 0)
    throw new ModelError('Invalid connection tolerance');
  if (customGraph !== null) {
    if (!(customGraph instanceof Graph)) throw new ModelError('Expected a Graph');
    const closed = new Set(
      Object.values(customGraph.graphDictionary[part.id] || {}).map((edge) => edge.conn_start)
    );
    return part.connections.flatMap((_, index) => (closed.has(index) ? [] : [index]));
  }
  const others = aggregation.aggregatedParts.filter((other) => other.id !== part.id);
  return part.connections.flatMap((connection, index) => {
    const origin = connection.plane.origin;
    if (!origin.toArray().every(Number.isFinite)) throw new ModelError('Invalid connection origin');
    const isBlocked = others.some((other) =>
      connectionsOnly
        ? other.connections.some((candidate) => {
            const otherOrigin = candidate.plane.origin;
            if (!otherOrigin.toArray().every(Number.isFinite))
              throw new ModelError('Invalid connection origin');
            return origin.distanceTo(otherOrigin) < tolerance;
          })
        : distanceToMesh(origin, other.geo) < tolerance
    );
    return isBlocked ? [] : [index];
  });
}

/**
 * Sequence-order IDs of a placed Part's descendant branch, including the Part, or
 * of its whole component. Unknown IDs return [].
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @param {boolean} [wholeComponent=false] Start from the component root
 * @returns {Array<number|string>}
 * @throws {ModelError} The parent chain is cyclic or names a missing Part
 */
export function branchIds(aggregation, id, wholeComponent = false) {
  let root = findPlacedPart(aggregation, id);
  if (!root) return [];
  const visited = new Set();
  while (wholeComponent && root.parent !== null) {
    if (visited.has(root.id)) throw new ModelError('Cyclic assembly');
    visited.add(root.id);
    root = placedPart(aggregation, root.parent);
  }
  const ids = descendantIds(aggregation, root.id);
  return aggregation.aggregatedParts.filter((part) => ids.has(part.id)).map((part) => part.id);
}

/** @typedef {import('./aggregation.js').Aggregation} Aggregation */

/** @typedef {import('./part.js').Part} Part */

/** @typedef {{partId: number|string, connectionId: number, plane: import('./plane.js').Plane, type: string, rules: import('./rule.js').Rule[]}} OpenConnection */

/** @typedef {import('../types/index.js').PlacementOption} PlacementOption */
