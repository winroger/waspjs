/** WaspJS — Full/Light Aggregation reader and writer. GH counterpart: src/wasp/core/aggregation.py. */
import { copyExtra } from './records.js';
import { ModelError } from '../../contracts/results.js';
import { Part } from '../part.js';
import { Rule } from '../rule.js';
import { Graph } from '../graph.js';
import { aggregationListFromData, aggregationPartsFromData } from './aggregationData.js';
import {
  assertAggregationState,
  findPlacedPart,
  occupyConnection,
  sequenceGraph,
} from '../aggregationState.js';

/** Record keys the reader owns; everything else is kept in _extraData. @internal */
export const aggregationKeys = new Set([
  'object_type',
  'name',
  'parts',
  'rules',
  'rnd_seed',
  'mode',
  'coll_check',
  'graph',
  'include_aggr_geo',
  'aggregated_parts',
  'aggregated_parts_sequence',
]);

/** One past the largest numeric placed ID, or the Part count when no ID is numeric. */
function nextIdAfter(parts) {
  const numericIds = parts
    .map((part) => part.id)
    .filter((id) => typeof id === 'number' && Number.isFinite(id));
  return numericIds.length ? Math.max(...numericIds) + 1 : parts.length;
}

/**
 * Reconstruct an Aggregation from prepared Full/Light data and check its placed state.
 * Compatibility limitation: field, catalog and global_constraints stay unknown keys,
 * written back unchanged without being evaluated; AdvancedPart records load as Part.
 * @internal
 * @param {typeof import('../aggregation.js').Aggregation} Aggregation
 * @param {import('../../types/index.js').AggregationData} data
 * @returns {import('../aggregation.js').Aggregation}
 * @throws {ModelError} The record or its placed state is invalid
 */
export function readAggregation(Aggregation, data) {
  if (data.aggregation_name !== undefined && data.name === undefined)
    throw new ModelError('Compact Save/Load data is not supported; use Full/Light data');
  if (data.coll_check != null && typeof data.coll_check !== 'boolean')
    throw new ModelError('Invalid coll_check', 'invalid_flag', 'coll_check');
  const parts = aggregationListFromData(data.parts).map((record) => Part.fromData(record));
  const rules = aggregationListFromData(data.rules).map((record) => Rule.fromData(record));
  const aggregation = new Aggregation(data.name, parts, rules, data.rnd_seed, data.mode ?? 0);
  aggregation.collisionCheck = data.coll_check ?? true;
  aggregation._extraData = globalThis.structuredClone(
    Object.fromEntries(Object.entries(data).filter(([key]) => !aggregationKeys.has(key)))
  );
  const basePartsByName = new Map();
  for (const part of parts)
    if (!basePartsByName.has(part.name)) basePartsByName.set(part.name, part);
  const placedRecords = aggregationPartsFromData(
    data.aggregated_parts,
    data.aggregated_parts_sequence
  );
  aggregation.aggregatedParts = placedRecords.map((record) => {
    if (Object.hasOwn(record, 'geometry')) return Part.fromData(record);
    const basePart = basePartsByName.get(record.name);
    if (!basePart) throw new ModelError(`Missing base part for ${record.name}`);
    return Part.fromData(record, basePart);
  });
  aggregation.aggregatedParts.forEach((part, index) => {
    // Stored open slots survive the rule-table reset, which reopens every slot.
    const storedActiveConnections = Array.isArray(placedRecords[index].active_connections)
      ? [...part.activeConnections]
      : null;
    part.resetPart(aggregation.ruleIndex);
    if (storedActiveConnections) part.activeConnections = storedActiveConnections;
  });
  // GH-Wasp difference: occupied slots stay occupied instead of being reset.
  const storedGraph = data.graph;
  if (storedGraph != null && (typeof storedGraph !== 'object' || Array.isArray(storedGraph)))
    throw new ModelError('Graph must be an adjacency dictionary', 'invalid_graph', 'graph');
  aggregation.graph =
    storedGraph && Object.keys(storedGraph).length
      ? Graph.fromData(storedGraph)
      : sequenceGraph(aggregation.aggregatedParts);
  assertAggregationState(aggregation);
  for (const part of aggregation.aggregatedParts) {
    if (part.parent === null) continue;
    occupyConnection(findPlacedPart(aggregation, part.parent), part.connOnParent);
    occupyConnection(part, part.connToParent);
  }
  aggregation._nextId = nextIdAfter(aggregation.aggregatedParts);
  return aggregation;
}

/**
 * Serialize the supported model state; GH from_data reads every key directly, so
 * absent kept values get GH empty defaults.
 * @internal
 * @param {import('../aggregation.js').Aggregation} aggregation
 * @param {boolean} [includeAggrGeo=true]
 * @returns {import('../../types/index.js').AggregationData}
 */
export function writeAggregation(aggregation, includeAggrGeo = true) {
  const extra = copyExtra(aggregation._extraData);
  const keptOr = (key, fallback) => (Object.hasOwn(extra, key) ? extra[key] : fallback);
  return {
    ...extra,
    object_type: 'Aggregation',
    name: aggregation.name,
    parts: Object.values(aggregation.parts).map((part) => part.toData()),
    rules: aggregation.rules.map((rule) => rule.toData()),
    rnd_seed: aggregation.randomSeed,
    global_constraints: keptOr('global_constraints', []),
    catalog: keptOr('catalog', null),
    mode: aggregation.mode,
    coll_check: aggregation.collisionCheck,
    field: keptOr('field', null),
    // Placed Parts assigned without a graph get their sequence graph, without
    // changing the aggregation during serialization.
    graph: (aggregation.graph.getNodes().length
      ? aggregation.graph
      : sequenceGraph(aggregation.aggregatedParts)
    ).toData(),
    include_aggr_geo: includeAggrGeo,
    aggregated_parts: Object.fromEntries(
      aggregation.aggregatedParts.map((part) => [String(part.id), part.toData(includeAggrGeo)])
    ),
    aggregated_parts_sequence: aggregation.aggregatedParts.map((part) => part.id),
  };
}
