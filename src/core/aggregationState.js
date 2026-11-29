/** WaspJS — placed-Part lookup, joints and invariants. GH counterpart: src/wasp/core/aggregation.py. */
import { ModelError } from '../contracts/results.js';
import { Graph } from './graph.js';

/** Per-aggregation id→array-index maps; keyed weakly so staged views get their own. */
const partIndexes = new WeakMap();

/**
 * Return the array index of the placed Part with exactly this ID, or -1.
 * The cached map is checked against the live array on every hit and rebuilt on a
 * miss, so callers that edit aggregatedParts directly never see a stale Part.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @returns {number}
 */
export function placedPartIndex(aggregation, id) {
  const parts = aggregation.aggregatedParts;
  const index = partIndexes.get(aggregation)?.get(id);
  if (index !== undefined && parts[index]?.id === id) return index;
  const indexById = new Map();
  parts.forEach((part, partIndex) => {
    if (!indexById.has(part.id)) indexById.set(part.id, partIndex);
  });
  partIndexes.set(aggregation, indexById);
  return indexById.get(id) ?? -1;
}

/**
 * Return the placed Part with exactly this ID, or null.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @returns {Part|null}
 */
export function findPlacedPart(aggregation, id) {
  const index = placedPartIndex(aggregation, id);
  return index < 0 ? null : aggregation.aggregatedParts[index];
}

/**
 * Return the placed Part with exactly this ID.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @returns {Part}
 * @throws {ModelError} unknown_part when no placed Part has this ID
 */
export function placedPart(aggregation, id) {
  const part = findPlacedPart(aggregation, id);
  if (!part) throw new ModelError('Placed Part not found', 'unknown_part', 'partId');
  return part;
}

/**
 * Close one connection slot. Replaces the array rather than editing it in place.
 * @internal
 * @param {Part} part
 * @param {number} connectionId Index into part.connections
 */
export function occupyConnection(part, connectionId) {
  part.activeConnections = part.activeConnections.filter((id) => id !== connectionId);
}

/**
 * Reopen one connection slot at the end of activeConnections unless it is open.
 * @internal
 * @param {Part} part
 * @param {number} connectionId Index into part.connections
 */
export function releaseConnection(part, connectionId) {
  if (!part.activeConnections.includes(connectionId))
    part.activeConnections = [...part.activeConnections, connectionId];
}

/**
 * Clear the parent link fields. Slots and the former parent's children are unchanged.
 * @internal
 * @param {Part} part
 */
export function clearParent(part) {
  part.parent = part.connOnParent = part.connToParent = null;
}

/**
 * Record child as a child of parent through the two connection slots.
 * Slot occupancy is unchanged.
 * @internal
 * @param {Part} child
 * @param {Part} parent
 * @param {number} connectionOnParent Slot index on the parent
 * @param {number} connectionToParent Slot index on the child
 */
export function setParent(child, parent, connectionOnParent, connectionToParent) {
  child.parent = parent.id;
  child.connOnParent = connectionOnParent;
  child.connToParent = connectionToParent;
  parent.children.push(child.id);
}

/**
 * Join child to parent and occupy both slots of the joint.
 * @internal
 * @param {Part} parent
 * @param {number} connectionOnParent
 * @param {Part} child
 * @param {number} connectionToParent
 */
export function connectParts(parent, connectionOnParent, child, connectionToParent) {
  setParent(child, parent, connectionOnParent, connectionToParent);
  occupyConnection(parent, connectionOnParent);
  occupyConnection(child, connectionToParent);
}

/**
 * Split the joint between child and its parent and reopen both slots.
 * @internal
 * @param {Part} parent
 * @param {Part} child
 */
export function disconnectParts(parent, child) {
  parent.children = parent.children.filter((id) => id !== child.id);
  releaseConnection(parent, child.connOnParent);
  releaseConnection(child, child.connToParent);
  clearParent(child);
}

/**
 * IDs of a placed Part and all of its descendants. Follows parent links rather than
 * caller-maintained children arrays; the result is in discovery order.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @returns {Set<number|string>}
 */
export function descendantIds(aggregation, id) {
  const childIds = new Map();
  for (const part of aggregation.aggregatedParts) {
    if (part.parent === null) continue;
    if (!childIds.has(part.parent)) childIds.set(part.parent, []);
    childIds.get(part.parent).push(part.id);
  }
  const ids = new Set([id]);
  // A Set iterator also visits IDs added during iteration.
  for (const current of ids) for (const childId of childIds.get(current) ?? []) ids.add(childId);
  return ids;
}

/**
 * Build the sequence graph from parent links, as GH Aggregation.__init__ does
 * for previously placed Parts: one node per Part and one edge per parent joint.
 * @internal
 * @param {Part[]} parts Placed Parts in sequence order
 * @returns {Graph}
 */
export function sequenceGraph(parts) {
  const graph = new Graph();
  for (const part of parts) {
    graph.addNode(part.id);
    if (part.parent !== null)
      graph.addEdge(part.parent, part.id, part.connOnParent, part.connToParent);
  }
  return graph;
}

/**
 * Check the placed-state invariants: unique valid IDs, valid open slots, consistent
 * parent/children links and graph edges, each slot occupied at most once, and an
 * acyclic hierarchy. Extra graph edges are allowed when their endpoints exist.
 * @internal
 * @param {{aggregatedParts: Part[], graph: Graph}} aggregation
 * @throws {ModelError} The first inconsistency, with its code and an aggregatedParts path
 */
export function assertAggregationState(aggregation) {
  checkPlacedState(
    aggregation.aggregatedParts,
    aggregation.graph.graphDictionary,
    (code, message, index, field) => {
      throw new ModelError(message, code, index < 0 ? field : `aggregatedParts[${index}].${field}`);
    }
  );
}

/**
 * Report every placed-state inconsistency of assertAggregationState, continuing after
 * each one so that independent problems are reported together.
 * @internal
 * @param {PlacedState[]} parts Placed Parts, or record views with the same fields
 * @param {Record<string, Record<string, import('../types/index.js').GraphEdge>>} graph
 *   Graph.graphDictionary
 * @param {(code: string, message: string, index: number, field: string) => void} report
 *   index is the position in parts, or -1 with field 'graph'
 */
export function checkPlacedState(parts, graph, report) {
  const byId = new Map();
  parts.forEach((part, index) => {
    if (
      !(
        (typeof part.id === 'number' && Number.isSafeInteger(part.id)) ||
        (typeof part.id === 'string' && part.id.length > 0)
      ) ||
      byId.has(String(part.id))
    ) {
      const code = byId.has(String(part.id)) ? 'duplicate_id' : 'invalid_id';
      report(code, 'Missing, invalid or duplicate part ID', index, 'id');
      return;
    }
    byId.set(String(part.id), part);
    const active = part.activeConnections;
    if (
      !Array.isArray(active) ||
      new Set(active).size !== active.length ||
      active.some((slot) => !Number.isInteger(slot) || !part.connections[slot])
    ) {
      report(
        'invalid_connections',
        `Invalid active_connections for ${part.id}`,
        index,
        'activeConnections'
      );
    }
  });
  const occupied = new Set();
  parts.forEach((part, index) => {
    if (!Object.hasOwn(graph, part.id))
      report('invalid_graph', `Graph missing part ${part.id}`, index, 'id');
    if (
      !Array.isArray(part.children) ||
      new Set(part.children.map(String)).size !== part.children.length ||
      part.children.some((id) => byId.get(String(id))?.parent !== part.id)
    ) {
      report('invalid_children', `Invalid children for ${part.id}`, index, 'children');
    }
    if (part.parent === null) return;
    const parent = byId.get(String(part.parent));
    const edge = graph[part.parent]?.[part.id];
    if (
      !parent ||
      !parent.children?.includes?.(part.id) ||
      !Number.isInteger(part.connOnParent) ||
      !parent.connections[part.connOnParent] ||
      !Number.isInteger(part.connToParent) ||
      !part.connections[part.connToParent] ||
      !edge ||
      edge.connStart !== part.connOnParent ||
      edge.connEnd !== part.connToParent
    ) {
      report('invalid_parent', `Invalid parent/connection/graph for ${part.id}`, index, 'parent');
      return;
    }
    for (const key of [`${part.parent}:${part.connOnParent}`, `${part.id}:${part.connToParent}`]) {
      if (occupied.has(key))
        report('invalid_occupancy', `Connection occupied twice: ${key}`, index, 'parent');
      occupied.add(key);
    }
  });
  const checked = new Set();
  parts.forEach((part, index) => {
    let current = part;
    const path = new Set();
    while (current && !checked.has(current.id)) {
      if (path.has(current.id)) {
        report('cyclic_hierarchy', 'Cyclic part hierarchy', index, 'parent');
        break;
      }
      path.add(current.id);
      current = current.parent === null ? null : byId.get(String(current.parent));
    }
    for (const id of path) checked.add(id);
  });
  for (const [node, neighbours] of Object.entries(graph)) {
    if (!byId.has(node))
      report('invalid_graph', `Graph references unknown part ${node}`, -1, 'graph');
    for (const edge of Object.values(neighbours)) {
      if (
        !byId.get(String(edge.end))?.connections[edge.connEnd] ||
        !byId.get(String(edge.start))?.connections[edge.connStart]
      ) {
        report('invalid_graph', 'Graph references unknown part or connection', -1, 'graph');
      }
    }
  }
}

/**
 * Placement fields read by checkPlacedState: a Part or a record view of one.
 * @typedef {Pick<Part, 'id'|'parent'|'connOnParent'|'connToParent'|'children'|'activeConnections'|'connections'>} PlacedState
 */

/** @typedef {import('./aggregation.js').Aggregation} Aggregation */

/** @typedef {import('./part.js').Part} Part */
