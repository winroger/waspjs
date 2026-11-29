/** WaspJS — compact placement record reader and writer; JS-specific project format. */
import { ModelError } from '../../contracts/results.js';
import { Attribute } from '../attributes.js';
import { Graph } from '../graph.js';
import { relativeTransform } from '../geometry/transforms.js';
import {
  assertAggregationState,
  findPlacedPart,
  occupyConnection,
  sequenceGraph,
} from '../aggregationState.js';
import { idFromData } from './aggregationData.js';
import { definitionFingerprint } from './definitionFingerprint.js';
import { transformFromData, transformToData } from './matrixData.js';
import { isRecord, readNested, splitRecord } from './records.js';

/** Value of the record's format key. */
export const PLACEMENT_FORMAT = 'waspjs.placement';

/** Record version this library reads and writes. */
export const PLACEMENT_VERSION = 1;

/** Top-level keys the reader owns; other keys are kept and written back. */
const RECORD_KEYS = new Set([
  'format',
  'version',
  'name',
  'definitions',
  'next_id',
  'coll_check',
  'mode',
  'rnd_seed',
  'graph',
  'parts',
]);

/** Keys of one placed-Part entry; other entry keys are dropped. */
const ENTRY_KEYS = new Set([
  'id',
  'name',
  'transform',
  'parent',
  'conn_on_parent',
  'conn_to_parent',
  'active_connections',
  'children',
  'attributes',
]);

/**
 * Write the placed state of an Aggregation as a placement record that refers to
 * its definitions by fingerprint. Optional entry keys (children, attributes) and
 * the top-level graph are written only when they differ from what the reader
 * derives, so a record normally holds poses, joints and open slots only.
 * @internal
 * @param {import('../aggregation.js').Aggregation} aggregation
 * @returns {import('../../types/index.js').PlacementData}
 * @throws {ModelError} A placed Part has no base definition of its name
 */
export function writePlacementData(aggregation) {
  const parts = aggregation.aggregatedParts;
  const derivedChildren = childrenBySequence(parts);
  const derivedGraph = sequenceGraph(parts).toData();
  const graph = aggregation.graph.getNodes().length ? aggregation.graph.toData() : derivedGraph;
  return {
    ...globalThis.structuredClone(aggregation._placementExtraData),
    format: PLACEMENT_FORMAT,
    version: PLACEMENT_VERSION,
    name: aggregation.name,
    definitions: { fingerprint: definitionFingerprint(aggregation) },
    next_id: aggregation._nextId,
    coll_check: aggregation.collisionCheck,
    mode: aggregation.mode,
    rnd_seed: aggregation.randomSeed,
    ...(JSON.stringify(graph) === JSON.stringify(derivedGraph) ? {} : { graph }),
    parts: parts.map((part, index) => {
      if (!Object.hasOwn(aggregation.parts, part.name))
        throw new ModelError(
          `Placed Part ${part.id} has no base definition "${part.name}"`,
          'missing_base',
          `aggregatedParts[${index}].name`
        );
      const entry = {
        id: part.id,
        name: part.name,
        transform: transformToData(part.transformation),
        parent: part.parent,
        conn_on_parent: part.connOnParent,
        conn_to_parent: part.connToParent,
        active_connections: [...part.activeConnections],
      };
      const children = derivedChildren.get(part.id) ?? [];
      if (!sameItems(part.children, children)) entry.children = [...part.children];
      const attributes = part.attributes.map((attribute) => attribute.toData());
      const base = aggregation.parts[part.name];
      if (
        attributes.length !== base.attributes.length ||
        (attributes.length &&
          JSON.stringify(attributes) !==
            JSON.stringify(
              placedAttributes(base, part.transformation).map((item) => item.toData())
            ))
      )
        entry.attributes = attributes;
      return entry;
    }),
  };
}

/**
 * Rebuild an Aggregation from a placement record and the definitions it names.
 * Placed Parts are base definitions transformed to their stored pose, so their
 * geometry, collider and connection frames are derived, not stored. The new
 * Aggregation shares the definitions' base Part objects and rules array and copies
 * their kept dataset records (field, catalog, global_constraints, unknown keys).
 * @internal
 * @param {typeof import('../aggregation.js').Aggregation} Aggregation
 * @param {import('../../types/index.js').PlacementData} record
 * @param {import('../aggregation.js').Aggregation} definitions
 * @returns {import('../aggregation.js').Aggregation}
 * @throws {ModelError} See Aggregation.fromPlacementData
 */
export function readPlacementData(Aggregation, record, definitions) {
  const { known, extra } = splitRecord(record, RECORD_KEYS, 'placement');
  if (known.format !== PLACEMENT_FORMAT)
    throw new ModelError(`Expected a "${PLACEMENT_FORMAT}" record`, 'unsupported_format', 'format');
  if (known.version !== PLACEMENT_VERSION)
    throw new ModelError(
      `Unsupported placement record version ${JSON.stringify(known.version)}; expected ${PLACEMENT_VERSION}`,
      'unsupported_format',
      'version'
    );
  const savedFingerprint = known.definitions?.fingerprint;
  if (typeof savedFingerprint !== 'string')
    throw new ModelError(
      'Expected a definitions fingerprint',
      'invalid_record',
      'definitions.fingerprint'
    );
  const fingerprint = definitionFingerprint(definitions);
  if (savedFingerprint !== fingerprint)
    throw new ModelError(
      `The record was saved against definitions ${savedFingerprint}, not the supplied ${fingerprint}`,
      'definition_mismatch',
      'definitions.fingerprint'
    );
  if (!Array.isArray(known.parts))
    throw new ModelError('Expected a parts array', 'invalid_parts', 'parts');
  if (known.coll_check != null && typeof known.coll_check !== 'boolean')
    throw new ModelError('Expected a boolean coll_check', 'invalid_flag', 'coll_check');
  if (known.rnd_seed != null && !Number.isFinite(known.rnd_seed))
    throw new ModelError('Expected a finite rnd_seed', 'invalid_record', 'rnd_seed');

  const entries = known.parts.map((entry, index) =>
    readNested(`parts[${index}]`, () => splitRecord(entry, ENTRY_KEYS, 'placed Part').known)
  );
  const missing = entries.flatMap((entry, index) =>
    typeof entry.name === 'string' && Object.hasOwn(definitions.parts, entry.name) ? [] : [index]
  );
  if (missing.length)
    throw new ModelError(
      `No base definition for ${missing
        .map((index) => `parts[${index}] ${JSON.stringify(entries[index].name)}`)
        .join(', ')}`,
      'missing_base',
      `parts[${missing[0]}].name`
    );

  const aggregation = new Aggregation(
    known.name,
    definitions.getBaseParts(),
    definitions.rules,
    known.rnd_seed ?? null,
    known.mode ?? 0
  );
  aggregation.collisionCheck = known.coll_check ?? true;
  aggregation._extraData = globalThis.structuredClone(definitions._extraData ?? {});
  aggregation._placementExtraData = extra;

  // Rule tables only hold rules whose partA is the Part's name; partition once
  // instead of scanning every rule for every placed Part.
  const rulesByName = new Map(entries.map((entry) => [entry.name, []]));
  definitions.rules.forEach((rule) => rulesByName.get(rule?.partA)?.push(rule));

  aggregation.aggregatedParts = entries.map((entry, index) =>
    readNested(`parts[${index}]`, () => {
      const base = definitions.parts[entry.name];
      const transformation = readNested('transform', () => transformFromData(entry.transform));
      const part = base.transform(relativeTransform(transformation, base.transformation));
      part.transformation = transformation;
      part.id = idFromData(entry.id);
      part.parent = idFromData(entry.parent);
      part.connOnParent = idFromData(entry.conn_on_parent);
      part.connToParent = idFromData(entry.conn_to_parent);
      if (entry.attributes != null)
        part.attributes = readArray(entry, 'attributes').map((attribute, i) =>
          readNested(`attributes[${i}]`, () => Attribute.fromData(attribute))
        );
      part.resetPart(rulesByName.get(entry.name));
      part.activeConnections = readArray(entry, 'active_connections').map(idFromData);
      return part;
    })
  );
  const derivedChildren = childrenBySequence(aggregation.aggregatedParts);
  aggregation.aggregatedParts.forEach((part, index) => {
    part.children =
      entries[index].children == null
        ? (derivedChildren.get(part.id) ?? [])
        : readNested(`parts[${index}]`, () => readArray(entries[index], 'children')).map(
            idFromData
          );
  });
  if (known.graph != null && !isRecord(known.graph))
    throw new ModelError('Graph must be an adjacency dictionary', 'invalid_record', 'graph');
  aggregation.graph =
    known.graph != null
      ? readNested('graph', () => Graph.fromData(known.graph))
      : sequenceGraph(aggregation.aggregatedParts);
  assertAggregationState(aggregation);
  // Joint slots stay occupied, as in the Full/Light reader.
  for (const part of aggregation.aggregatedParts) {
    if (part.parent === null) continue;
    occupyConnection(findPlacedPart(aggregation, part.parent), part.connOnParent);
    occupyConnection(part, part.connToParent);
  }
  aggregation._nextId = readNextId(known.next_id, aggregation.aggregatedParts);
  return aggregation;
}

/**
 * Attributes of a base definition placed at a cumulative pose, as the reader builds
 * them through Part.transform.
 */
function placedAttributes(base, transformation) {
  if (base.attributes.every((attribute) => !attribute.transformable))
    return base.attributes.map((attribute) => attribute.copy());
  const matrix = relativeTransform(transformation, base.transformation);
  return base.attributes.map((attribute) => attribute.transform(matrix));
}

/** Child IDs per parent ID, in sequence order, from the parent links. */
function childrenBySequence(parts) {
  const children = new Map();
  for (const part of parts) {
    if (part.parent === null) continue;
    if (!children.has(part.parent)) children.set(part.parent, []);
    children.get(part.parent).push(part.id);
  }
  return children;
}

// The stored allocator must lie beyond every numeric ID, so IDs are never reused.
function readNextId(value, parts) {
  const minimum = parts.reduce(
    (next, part) => (typeof part.id === 'number' ? Math.max(next, part.id + 1) : next),
    0
  );
  if (!Number.isInteger(value) || value < minimum || value > Number.MAX_SAFE_INTEGER + 1)
    throw new ModelError(
      `Expected an integer next_id of at least ${minimum}`,
      'invalid_record',
      'next_id'
    );
  return value;
}

function readArray(entry, key) {
  if (!Array.isArray(entry[key]))
    throw new ModelError(`Expected a ${key} array`, 'invalid_collection', key);
  return entry[key];
}

function sameItems(first, second) {
  return first.length === second.length && first.every((item, index) => item === second[index]);
}
