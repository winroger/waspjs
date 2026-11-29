/** WaspJS — Full/Light assembly transport; Aggregation remains the model owner. */
import { ModelError } from '../../contracts/results.js';
import { Part } from '../part.js';
import { Rule } from '../rule.js';
import { Graph } from '../graph.js';
import {
  aggregationListFromData,
  aggregationPartsFromData,
  assertAggregationState,
} from './aggregationData.js';

// Compatibility limitation: AdvancedPart records load as Part with their extra keys kept.
function restorePart(partData, basePart = null) {
  if (['Part', 'AdvancedPart'].includes(partData.class_type)) {
    return Part.fromData(partData, basePart);
  }

  throw new ModelError(`Unsupported part class_type: ${partData['class_type']}`);
}

function computeNextId(parts) {
  const numericIds = parts
    .map((part) => part.id)
    .filter((id) => typeof id === 'number' && Number.isFinite(id));

  if (numericIds.length === 0) {
    return parts.length;
  }

  return Math.max(...numericIds) + 1;
}

// GH __init__ builds this sequence graph when importing previous parts.
function sequenceGraph(parts) {
  const graph = new Graph();
  for (const part of parts) {
    graph.addNode(part.id);
    if (part.parent !== null)
      graph.addEdge(part.parent, part.id, part.connOnParent, part.connToParent);
  }
  return graph;
}

/** Reconstruct prepared core records without a second model owner. @internal */
export function readAggregation(Aggregation, data) {
  if (data.aggregation_name !== undefined && data.name === undefined) {
    throw new ModelError('Compact Save/Load data is not supported; use Full/Light data');
  }
  if (data.coll_check != null && typeof data.coll_check !== 'boolean')
    throw new ModelError('Invalid coll_check');
  const dName = data['name'];
  const dParts = aggregationListFromData(data['parts']).map((raw) => restorePart(raw));

  const dRules = aggregationListFromData(data['rules']).map((rule) => Rule.fromData(rule));

  const dRndSeed = data['rnd_seed'];

  const aggregation = new Aggregation(dName, dParts, dRules, dRndSeed, data.mode ?? 0);
  aggregation.collisionCheck = data.coll_check ?? true;
  // Compatibility limitation: field, catalog and global_constraints stay unknown keys,
  // kept and written back unchanged without being evaluated.
  const known = new Set([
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
  aggregation._extraData = globalThis.structuredClone(
    Object.fromEntries(Object.entries(data).filter(([key]) => !known.has(key)))
  );
  const aggregatedPartsData = aggregationPartsFromData(
    data['aggregated_parts'],
    data['aggregated_parts_sequence']
  );

  const dAggregatedParts = [];
  const dAggregatedPartsData = [];
  for (const aggrPartData of aggregatedPartsData) {
    let aggrPart = null;

    if (Object.prototype.hasOwnProperty.call(aggrPartData, 'geometry')) {
      aggrPart = restorePart(aggrPartData);
    } else {
      let basePart = null;
      for (const part of dParts) {
        if (part.name === aggrPartData['name']) {
          basePart = part;
          break;
        }
      }

      if (basePart !== null) {
        aggrPart = restorePart(aggrPartData, basePart);
      }
    }

    if (aggrPart === null) throw new ModelError(`Missing base part for ${aggrPartData.name}`);
    dAggregatedParts.push(aggrPart);
    dAggregatedPartsData.push(aggrPartData);
  }

  aggregation.aggregatedParts = dAggregatedParts;
  aggregation.aggregatedParts.forEach((part, index) => {
    const serializedActiveConnections = Array.isArray(
      dAggregatedPartsData[index].active_connections
    )
      ? [...part.activeConnections]
      : null;
    part.resetPart(aggregation.rules);
    if (Array.isArray(serializedActiveConnections)) {
      part.activeConnections = [...serializedActiveConnections];
    }
  });
  // GH-Wasp difference: preserve occupancy instead of resetting used connections.
  const storedGraph = data.graph;
  if (storedGraph != null && (typeof storedGraph !== 'object' || Array.isArray(storedGraph))) {
    throw new ModelError('Graph must be an adjacency dictionary');
  }
  aggregation.graph =
    storedGraph && Object.keys(storedGraph).length
      ? Graph.fromData(storedGraph)
      : sequenceGraph(aggregation.aggregatedParts);
  assertAggregationState(aggregation);
  for (const part of aggregation.aggregatedParts) {
    if (part.parent === null) continue;
    const parent = aggregation.aggregatedParts.find((p) => p.id === part.parent);
    parent.activeConnections = parent.activeConnections.filter((i) => i !== part.connOnParent);
    part.activeConnections = part.activeConnections.filter((i) => i !== part.connToParent);
  }
  aggregation._nextId = computeNextId(aggregation.aggregatedParts);

  return aggregation;
}

/** Serialize supported model state independently of editing algorithms. @internal */
export function writeAggregation(aggregation, includeAggrGeo = true) {
  const extra = globalThis.structuredClone(aggregation._extraData);
  const aggregatedParts = Object.fromEntries(
    aggregation.aggregatedParts.map((part) => [
      String(part.id),
      part.toData(includeAggrGeo, includeAggrGeo),
    ])
  );
  const aggregatedPartsSequence = aggregation.aggregatedParts.map((part) => part.id);

  // GH from_data reads these keys directly, so absent kept values get GH empty defaults.
  return {
    ...extra,
    object_type: 'Aggregation',
    name: aggregation.name,
    parts: Object.values(aggregation.parts).map((part) => part.toData()),
    rules: aggregation.rules.map((rule) => rule.toData()),
    rnd_seed: aggregation.randomSeed,
    global_constraints: Object.hasOwn(extra, 'global_constraints') ? extra.global_constraints : [],
    catalog: Object.hasOwn(extra, 'catalog') ? extra.catalog : null,
    mode: aggregation.mode,
    coll_check: aggregation.collisionCheck,
    field: Object.hasOwn(extra, 'field') ? extra.field : null,
    // Legacy callers can supply placed parts directly; recover their graph
    // for export without mutating the aggregation during serialization.
    graph: (aggregation.graph.getNodes().length
      ? aggregation.graph
      : sequenceGraph(aggregation.aggregatedParts)
    ).toData(),
    include_aggr_geo: includeAggrGeo,
    aggregated_parts: aggregatedParts,
    aggregated_parts_sequence: aggregatedPartsSequence,
  };
}
