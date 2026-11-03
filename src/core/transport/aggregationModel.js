/** WaspJS — Full/Light and compact assembly transport; Aggregation remains the model owner. */
import { ModelError } from '../../contracts/results.js';
import { Part, AdvancedPart } from '../part.js';
import { Rule } from '../rule.js';
import { Graph } from '../graph.js';
import { Field } from '../field.js';
import { PartCatalog } from '../partCatalog.js';
import { supportedMode } from '../aggregationMode.js';
import { transformToData } from './matrixData.js';
import {
  aggregationListFromData,
  aggregationPartsFromData,
  assertAggregationState,
} from './aggregationData.js';

function restorePart(partData, basePart = null) {
  if (partData['class_type'] === 'Part') {
    return Part.fromData(partData, basePart);
  }
  if (partData.class_type === 'AdvancedPart') return AdvancedPart.fromData(partData, basePart);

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
    throw new ModelError('Compact data requires loadAggregation with external base parts');
  }
  const mode = supportedMode(data.mode ?? 0);
  if (data.field != null && !Array.isArray(data.field))
    throw new ModelError('Field data must be an array');
  if (data.field?.length && mode !== 0)
    throw new ModelError('Fields outside aggregation mode 0 are not implemented');
  const fields = (data.field ?? []).map((raw) => Field.fromData(raw));
  if (data.coll_check != null && typeof data.coll_check !== 'boolean')
    throw new ModelError('Invalid coll_check');
  const dName = data['name'];
  const dParts = aggregationListFromData(data['parts']).map((raw) => restorePart(raw));

  const dRules = aggregationListFromData(data['rules']).map((rule) => Rule.fromData(rule));

  const dRndSeed = data['rnd_seed'];

  if (
    data.global_constraints != null &&
    (!Array.isArray(data.global_constraints) || data.global_constraints.length > 0)
  ) {
    throw new ModelError('Global constraints deserialization is not implemented');
  }
  if (data.catalog != null && mode !== 0) {
    throw new ModelError('Inventory catalog is not implemented outside aggregation mode 0');
  }
  const catalog = data.catalog == null ? null : PartCatalog.fromData(data.catalog);
  const aggregation = new Aggregation(dName, dParts, dRules, dRndSeed, mode, catalog, fields);
  aggregation.collisionCheck = data.coll_check ?? true;
  const known = new Set([
    'object_type',
    'name',
    'parts',
    'rules',
    'rnd_seed',
    'global_constraints',
    'catalog',
    'mode',
    'coll_check',
    'field',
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
  const mode = supportedMode(aggregation.mode);
  aggregation._assertFieldSupport();
  const aggregatedParts = Object.fromEntries(
    aggregation.aggregatedParts.map((part) => [
      String(part.id),
      part.toData(includeAggrGeo, includeAggrGeo),
    ])
  );
  const aggregatedPartsSequence = aggregation.aggregatedParts.map((part) => part.id);

  return {
    ...globalThis.structuredClone(aggregation._extraData),
    object_type: 'Aggregation',
    name: aggregation.name,
    parts: Object.values(aggregation.parts).map((part) => part.toData()),
    rules: aggregation.rules.map((rule) => rule.toData()),
    rnd_seed: aggregation.randomSeed,
    global_constraints: [],
    catalog: aggregation._getCatalog()?.toData() ?? null,
    mode,
    coll_check: aggregation.collisionCheck,
    field: aggregation.getFields().length
      ? aggregation.getFields().map((field) => field.toData())
      : null,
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

/** Serialize the intentionally narrower compact transport. @internal */
export function writeCompactAggregation(aggregation) {
  if (aggregation.getFields().length)
    throw new ModelError('Compact format cannot preserve Fields; use full/light core data');
  if (aggregation._getCatalog())
    throw new ModelError(
      'Compact format cannot preserve inventory catalog; use full/light core data'
    );
  const parts = Object.fromEntries(
    aggregation.aggregatedParts.map((part) => [
      String(part.id),
      {
        name: part.name,
        active_connections: [...part.activeConnections],
        parent: part.parent,
        children: [...part.children],
        transform: transformToData(part.transformation),
        is_constrained: part.isConstrained,
      },
    ])
  );

  return {
    aggregation_name: aggregation.name,
    parts,
  };
}
