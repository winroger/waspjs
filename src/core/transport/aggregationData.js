/** WaspJS — Aggregation record normalization and reconstructed-state integrity; JS transport helpers. */
import { ModelError } from '../../contracts/results.js';

/** Internal serialized list/dictionary normalization; preserves legacy empty-list defaults. @internal */
export function aggregationListFromData(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'object') return Object.values(value);
  return [];
}

/** Internal placed-record sequence conversion; no authoring or construction. @internal */
export function aggregationPartsFromData(value, sequence = []) {
  if (!value) return [];
  if (typeof value !== 'object') throw new ModelError('Invalid aggregated_parts');
  if (Array.isArray(value)) {
    if (!sequence?.length) return value;
    const keyed = Object.fromEntries(value.map((part) => [part.id, part]));
    if (Object.keys(keyed).length !== value.length) throw new ModelError('Duplicate part IDs');
    return aggregationPartsFromData(keyed, sequence);
  }
  if (Array.isArray(sequence) && sequence.length > 0) {
    const keys = sequence.map(String);
    if (
      new Set(keys).size !== keys.length ||
      keys.length !== Object.keys(value).length ||
      keys.some((key) => !Object.hasOwn(value, key))
    ) {
      throw new ModelError('Invalid aggregated_parts_sequence: missing or duplicate part');
    }
    return keys.map((key) => value[key]);
  }
  return Object.values(value);
}

/** Serialized aggregation state integrity after reconstruction; not a constructor scan. @internal */
export function assertAggregationState(aggregation) {
  const parts = aggregation.aggregatedParts;
  const byId = new Map();
  for (const part of parts) {
    if (
      !(
        (typeof part.id === 'number' && Number.isSafeInteger(part.id)) ||
        (typeof part.id === 'string' && part.id.length > 0)
      ) ||
      byId.has(String(part.id))
    ) {
      throw new ModelError('Missing, invalid or duplicate part ID');
    }
    byId.set(String(part.id), part);
    if (
      new Set(part.activeConnections).size !== part.activeConnections.length ||
      part.activeConnections.some((i) => !Number.isInteger(i) || !part.connections[i])
    ) {
      throw new ModelError(`Invalid active_connections for ${part.id}`);
    }
  }
  const occupied = new Set();
  const graph = aggregation.graph.graphDictionary;
  for (const part of parts) {
    if (!Object.hasOwn(graph, part.id)) throw new ModelError(`Graph missing part ${part.id}`);
    if (
      new Set(part.children.map(String)).size !== part.children.length ||
      part.children.some((id) => byId.get(String(id))?.parent !== part.id)
    ) {
      throw new ModelError(`Invalid children for ${part.id}`);
    }
    if (part.parent !== null) {
      const parent = byId.get(String(part.parent));
      const edge = graph[part.parent]?.[part.id];
      if (
        !parent ||
        !parent.children.includes(part.id) ||
        !Number.isInteger(part.connOnParent) ||
        !parent.connections[part.connOnParent] ||
        !Number.isInteger(part.connToParent) ||
        !part.connections[part.connToParent] ||
        !edge ||
        edge.conn_start !== part.connOnParent ||
        edge.conn_end !== part.connToParent
      ) {
        throw new ModelError(`Invalid parent/connection/graph for ${part.id}`);
      }
      for (const key of [
        `${part.parent}:${part.connOnParent}`,
        `${part.id}:${part.connToParent}`,
      ]) {
        if (occupied.has(key)) throw new ModelError(`Connection occupied twice: ${key}`);
        occupied.add(key);
      }
    }
  }
  const checked = new Set();
  for (const part of parts) {
    let current = part;
    const path = new Set();
    while (current && !checked.has(current.id)) {
      if (path.has(current.id)) throw new ModelError('Cyclic part hierarchy');
      path.add(current.id);
      current = current.parent === null ? null : byId.get(String(current.parent));
    }
    for (const id of path) checked.add(id);
  }
  for (const [node, neighbours] of Object.entries(graph)) {
    if (!byId.has(node)) throw new ModelError(`Graph references unknown part ${node}`);
    for (const edge of Object.values(neighbours)) {
      if (
        !byId.get(String(edge.end))?.connections[edge.conn_end] ||
        !byId.get(String(edge.start))?.connections[edge.conn_start]
      ) {
        throw new ModelError('Graph references unknown part or connection');
      }
    }
  }
}
/**
 * JS-specific ID transport conversion for Part.fromData's int-or-original convention.
 * Missing values become null; whole integer strings become numbers. Other inputs,
 * including names such as "42-beam", pass through. This does not validate IDs,
 * numeric range or references; those are separate transport/workflow requirements.
 * @internal Not exported from the package root.
 * @param {unknown} value Serialized ID
 * @returns {unknown} Converted ID or the original value
 */
export function idFromData(value) {
  if (value === null || value === undefined || value === '') return null;
  return typeof value === 'string' && /^[+-]?\d+$/.test(value) ? Number(value) : value;
}
