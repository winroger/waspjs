/** WaspJS — read-only Aggregation queries. GH counterpart: src/wasp/core/aggregation.py. */
import { ModelError } from '../contracts/results.js';
import { copyMesh } from './geometry/meshes.js';
import { distanceToMesh } from './geometry/collision.js';
import { colliderBlocked, placementObstacles } from './geometry/placementCollision.js';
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
 * Open connection slots of one placed Part; unknown IDs return [].
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} partId
 * @returns {OpenConnection[]}
 */
export function partOpenConnections(aggregation, partId) {
  const part = findPlacedPart(aggregation, partId);
  return collectOpenConnections(part ? [part] : []);
}

/**
 * Collision-free placements at one parent, or at selected slots of it. An unknown
 * parent, or a selected slot that is not open, returns [].
 * @internal
 * @param {Aggregation} aggregation
 * @param {string} partName Base definition name
 * @param {number|string} parentPartId
 * @param {number[]} [connectionIds] Selected slots; omitted means every open slot
 * @returns {PlacementOption[]}
 */
export function validPlacementsAt(aggregation, partName, parentPartId, connectionIds) {
  const parent = findPlacedPart(aggregation, parentPartId);
  if (
    !parent ||
    connectionIds?.some((id) => !parent.activeConnections.includes(id) || !parent.connections[id])
  )
    return [];
  return collectValidPlacements(aggregation, partName, [parent], connectionIds);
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
  // Placed Parts do not change during the query, so obstacle bounds are built once.
  const obstacles = placementObstacles(aggregation.aggregatedParts);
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
        if (aggregation._checkCollision(collisionProbe(basePart, transform), obstacles)) continue;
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
 * @returns {import('../types/index.js').CollisionReportEntry[]}
 */
export function collisionReport(aggregation) {
  const report = [];
  const parts = aggregation.aggregatedParts;
  const entries = placementObstacles(parts).entries;
  for (const [index, first] of parts.entries()) {
    for (let otherIndex = index + 1; otherIndex < parts.length; otherIndex++) {
      const firstBlocked = colliderBlocked(entries[index], [entries[otherIndex]]);
      const secondBlocked = colliderBlocked(entries[otherIndex], [entries[index]]);
      if (firstBlocked || secondBlocked)
        report.push({
          firstId: first.id,
          secondId: parts[otherIndex].id,
          firstBlocked,
          secondBlocked,
        });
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
 * @throws {ModelError} invalid_option for an invalid flag, tolerance or graph;
 *   invalid_plane for a nonfinite connection origin
 */
export function freeConnections(aggregation, part, connectionsOnly, customGraph, tolerance) {
  if (typeof connectionsOnly !== 'boolean')
    throw new ModelError(
      'Expected a boolean connectionsOnly flag',
      'invalid_option',
      'connectionsOnly'
    );
  if (!Number.isFinite(tolerance) || tolerance < 0)
    throw new ModelError('Invalid connection tolerance', 'invalid_option', 'tolerance');
  if (customGraph !== null) {
    if (!(customGraph instanceof Graph))
      throw new ModelError('Expected a Graph', 'invalid_option', 'customGraph');
    const closed = new Set(
      Object.values(customGraph.graphDictionary[part.id] || {}).map((edge) => edge.connStart)
    );
    return part.connections.flatMap((_, index) => (closed.has(index) ? [] : [index]));
  }
  const others = aggregation.aggregatedParts.filter((other) => other.id !== part.id);
  return part.connections.flatMap((connection, index) => {
    const origin = connection.plane.origin;
    if (!origin.toArray().every(Number.isFinite))
      throw new ModelError('Invalid connection origin', 'invalid_plane');
    const isBlocked = others.some((other) =>
      connectionsOnly
        ? other.connections.some((candidate) => {
            const otherOrigin = candidate.plane.origin;
            if (!otherOrigin.toArray().every(Number.isFinite))
              throw new ModelError('Invalid connection origin', 'invalid_plane');
            return origin.distanceTo(otherOrigin) < tolerance;
          })
        : distanceToMesh(origin, other.geo) < tolerance
    );
    return isBlocked ? [] : [index];
  });
}

/** Keys getConnectionContacts accepts. */
const contactOptionKeys = new Set(['part', 'tolerance', 'angleTolerance', 'checkRules']);

/**
 * Coinciding connection frames between Parts that are not joined at them; see
 * Aggregation.getConnectionContacts. Connection origins go into a spatial hash with
 * cells of the tolerance size, so only origins in neighbouring cells are compared.
 * @internal
 * @param {Aggregation} aggregation
 * @param {ContactOptions} options
 * @returns {ConnectionContact[]}
 * @throws {ModelError} invalid_option for a non-object, an unknown key or a bad value;
 *   invalid_plane for a nonfinite connection origin
 */
export function connectionContacts(aggregation, options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options))
    throw new ModelError('Expected a contact options object', 'invalid_option');
  for (const key of Object.keys(options))
    if (!contactOptionKeys.has(key))
      throw new ModelError(`Unknown contact option: ${key}`, 'invalid_option', key);
  const { part = null, tolerance = 0.002, angleTolerance = 1e-5, checkRules = false } = options;
  if (!Number.isFinite(tolerance) || tolerance < 0)
    throw new ModelError('Invalid contact tolerance', 'invalid_option', 'tolerance');
  if (!Number.isFinite(angleTolerance) || angleTolerance < 0)
    throw new ModelError('Invalid contact angle tolerance', 'invalid_option', 'angleTolerance');
  if (typeof checkRules !== 'boolean')
    throw new ModelError('Expected a boolean checkRules flag', 'invalid_option', 'checkRules');
  const parts = aggregation.aggregatedParts;
  // Distances are strict, so a zero tolerance has no contacts.
  if (tolerance === 0) return [];
  const cellOf = (origin) => {
    if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z))
      throw new ModelError('Invalid connection origin', 'invalid_plane');
    return [origin.x, origin.y, origin.z].map((value) => Math.floor(value / tolerance));
  };
  const cells = new Map();
  parts.forEach((other, index) => {
    if (part && other.id === part.id) return;
    other.connections.forEach((connection, connectionId) => {
      const key = cellOf(connection.plane.origin).join(',');
      const entry = { part: other, index, connectionId, plane: connection.plane };
      const cell = cells.get(key);
      if (cell) cell.push(entry);
      else cells.set(key, [entry]);
    });
  });
  const joints = new Set();
  const joint = (firstId, firstConnection, secondId, secondConnection) => {
    joints.add(`${firstId}:${firstConnection}|${secondId}:${secondConnection}`);
    joints.add(`${secondId}:${secondConnection}|${firstId}:${firstConnection}`);
  };
  for (const placed of parts)
    if (placed.parent !== null)
      joint(placed.parent, placed.connOnParent, placed.id, placed.connToParent);
  for (const neighbours of Object.values(aggregation.graph.graphDictionary))
    for (const edge of Object.values(neighbours))
      joint(edge.start, edge.connStart, edge.end, edge.connEnd);
  const minCos = Math.cos(angleTolerance);
  const ruleIndex = checkRules ? aggregation.ruleIndex : null;
  const contacts = [];
  const queries = part ? [[-1, part]] : [...parts.entries()];
  for (const [index, first] of queries) {
    first.connections.forEach((connection, firstConnectionId) => {
      const [x, y, z] = cellOf(connection.plane.origin);
      const matches = [];
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++)
            for (const entry of cells.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
              if (entry.index <= index || entry.part.id === first.id) continue;
              if (connection.plane.origin.distanceTo(entry.plane.origin) >= tolerance) continue;
              const normal = connection.plane.zAxis;
              const otherNormal = entry.plane.zAxis;
              // Opposing normals: the angle between one normal and the reversed other.
              if (-normal.dot(otherNormal) / (normal.length() * otherNormal.length()) < minCos)
                continue;
              if (
                joints.has(
                  `${first.id}:${firstConnectionId}|${entry.part.id}:${entry.connectionId}`
                )
              )
                continue;
              matches.push(entry);
            }
      matches.sort((a, b) => a.index - b.index || a.connectionId - b.connectionId);
      for (const entry of matches) {
        if (
          checkRules &&
          !ruleIndex.hasRule(first.name, firstConnectionId, entry.part.name, entry.connectionId) &&
          !ruleIndex.hasRule(entry.part.name, entry.connectionId, first.name, firstConnectionId)
        )
          continue;
        contacts.push({
          firstId: first.id,
          firstConnectionId,
          secondId: entry.part.id,
          secondConnectionId: entry.connectionId,
        });
      }
    });
  }
  return contacts;
}

/**
 * Sequence-order IDs of a placed Part's descendant branch, including the Part, or
 * of its whole component. Unknown IDs return [].
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @param {boolean} [wholeComponent=false] Start from the component root
 * @returns {Array<number|string>}
 * @throws {ModelError} cyclic_hierarchy for a cyclic parent chain; unknown_part when
 *   it names a missing Part
 */
export function branchIds(aggregation, id, wholeComponent = false) {
  let root = findPlacedPart(aggregation, id);
  if (!root) return [];
  const visited = new Set();
  while (wholeComponent && root.parent !== null) {
    if (visited.has(root.id)) throw new ModelError('Cyclic assembly', 'cyclic_hierarchy');
    visited.add(root.id);
    root = placedPart(aggregation, root.parent);
  }
  const ids = descendantIds(aggregation, root.id);
  return aggregation.aggregatedParts.filter((part) => ids.has(part.id)).map((part) => part.id);
}

/** @import { Aggregation } from './aggregation.js' */

/** @import { Part } from './part.js' */

/**
 * @import {
 *   ConnectionContact,
 *   ContactOptions,
 *   OpenConnection,
 *   PlacementOption,
 * } from '../types/index.js'
 */
