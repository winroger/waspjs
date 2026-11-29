/** WaspJS — Full/Light data diagnostics without reconstruction; JS-specific checks. */
import { isExpectedError } from '../contracts/results.js';
import { checkPlacedState, sequenceGraph } from '../core/aggregationState.js';
import { KNOWN_KEYS as COLLIDER_KEYS, checkColliderData } from '../core/collider.js';
import { KNOWN_KEYS as CONNECTION_KEYS } from '../core/connection.js';
import { Graph } from '../core/graph.js';
import { KNOWN_KEYS as PART_KEYS, checkPartData } from '../core/part.js';
import { Rule } from '../core/rule.js';
import { aggregationPartsFromData } from '../core/transport/aggregationData.js';
import { aggregationKeys } from '../core/transport/aggregationModel.js';
import { integerFromData, isRecord } from '../core/transport/records.js';
import { issue, validateJson } from './common.js';

/** GH records kept but not evaluated: scalar Fields, inventory and global constraints. */
const unsupportedKeys = ['field', 'catalog', 'global_constraints'];

/** Keys the value-record readers keep; others are dropped with a warning. */
const planeKeys = new Set(['origin', 'xaxis', 'yaxis', 'zaxis']);
const meshKeys = new Set(['vertices', 'faces']);

/** Wire names of the placed-state fields that checkPlacedState reports. */
const placedFieldKeys = {
  id: 'id',
  activeConnections: 'active_connections',
  children: 'children',
  parent: 'parent',
};

/** Input path of a key inside a record path. */
const at = (path, key) => `${path}[${JSON.stringify(key)}]`;

/** Prefix a reader error path with the record path. */
const joinPath = (path, errorPath) =>
  !errorPath ? path : errorPath.startsWith('[') ? path + errorPath : `${path}.${errorPath}`;

/**
 * Diagnose Full/Light aggregation data without building meshes or an Aggregation;
 * meant for servers that check uploads and saves. Per-record checks are the Part,
 * Connection, Collider, Attribute, Rule and Graph reader guards, reported with their
 * codes at data-relative paths. Added are the checks a single record cannot make:
 * rule endpoints, duplicate names, missing bases, record order, the placed hierarchy
 * and graph edges, kept values that JSON cannot represent, and warnings for kept
 * but unevaluated features. Independent errors are reported together. The time is
 * linear in the number of Parts, connections and rules.
 * Compatibility limitation: a Light record that needs the inverse of a singular base
 * pose is only rejected by importAggregation, which reconstructs it.
 * @param {unknown} data Parsed Full/Light record
 * @returns {import('../types/index.js').Diagnostic[]} Errors and warnings; empty when
 *   the data loads without notes. Malformed data never throws.
 */
export function validateAggregationData(data) {
  const diagnostics = [];
  if (!isRecord(data)) {
    issue(diagnostics, 'invalid_data', 'data', 'Expected a parsed aggregation object');
    return diagnostics;
  }
  const report = (path) => (error) =>
    issue(diagnostics, error.code, joinPath(path, error.path), error.message);
  // Run a reader guard; a library ModelError becomes a diagnostic at the path.
  const read = (path, reader) => {
    try {
      return reader();
    } catch (error) {
      if (isExpectedError(error)) report(path)(error);
      else if (error?.name === 'DataCloneError')
        issue(diagnostics, 'invalid_json', path, 'Expected JSON data without runtime objects');
      else throw error;
      return undefined;
    }
  };
  if (
    data.aggregation_name !== undefined ||
    (data.object_type != null && data.object_type !== 'Aggregation')
  )
    issue(diagnostics, 'format_mismatch', 'data', 'Expected Full/Light core aggregation data');
  if (typeof data.name !== 'string')
    issue(diagnostics, 'invalid_name', 'data.name', 'Expected an aggregation name');
  if (data.coll_check != null && typeof data.coll_check !== 'boolean')
    issue(diagnostics, 'invalid_flag', 'data.coll_check', 'Expected a boolean');
  // The readers check every value they read; kept values are checked here.
  for (const key of Object.keys(data))
    if (!aggregationKeys.has(key) || key === 'graph')
      validateJson(data[key], at('data', key), diagnostics);

  // Base definitions by name: record count and the first record's connection count.
  const bases = new Map();
  forEachRecord(data.parts, 'data.parts', diagnostics, (raw, path) => {
    if (raw?.name === '__proto__')
      issue(
        diagnostics,
        'unsupported_part_name',
        `${path}.name`,
        'This base Part name cannot be represented by the current Aggregation dictionary'
      );
    if (read(path, () => checkPartData(raw, false, report(path))))
      partNotes(raw, path, diagnostics);
    if (typeof raw?.name !== 'string') return;
    const base = bases.get(raw.name);
    if (!base) {
      const connections = Array.isArray(raw.connections) ? raw.connections.length : 0;
      bases.set(raw.name, { count: 1, connections });
      return;
    }
    base.count++;
    issue(diagnostics, 'duplicate_name', `${path}.name`, 'Base Part names must be unique');
  });

  let hasRules = false;
  forEachRecord(data.rules, 'data.rules', diagnostics, (raw, path) => {
    hasRules = true;
    const rule = read(path, () => Rule.fromData(raw));
    for (const key of Object.keys(rule?._extraData ?? {}))
      validateJson(raw[key], at(path, key), diagnostics);
    // Endpoints are resolved from the record, so they are checked even when the
    // reader rejected another field of the same rule.
    ruleEndpoint(raw?.part1, raw?.conn1, path, 'part1', 'conn1', bases, diagnostics);
    ruleEndpoint(raw?.part2, raw?.conn2, path, 'part2', 'conn2', bases, diagnostics);
  });
  if (hasRules && !bases.size)
    issue(diagnostics, 'invalid_parts', 'data.parts', 'Provide base Parts for rule endpoints');

  const views = new Map();
  let isPlacedValid = true;
  forEachRecord(data.aggregated_parts, 'data.aggregated_parts', diagnostics, (raw, path) => {
    // As in the reader, a record with inline geometry is read without its base.
    const hasBase =
      !(isRecord(raw) && Object.hasOwn(raw, 'geometry')) && bases.get(raw?.name)?.count === 1;
    const view = read(path, () => checkPartData(raw, hasBase, report(path)));
    if (!view) {
      isPlacedValid = false;
      return;
    }
    partNotes(raw, path, diagnostics);
    views.set(raw, { view, path });
  });
  if (isPlacedValid) placedState(data, views, read, diagnostics);

  if (data.mode != null && Number(data.mode) !== 0)
    issue(
      diagnostics,
      'feature_not_supported',
      'data.mode',
      'Placement and growth behave as mode 0; the stored mode is written back unchanged',
      'warning'
    );
  for (const key of unsupportedKeys) {
    const value = data[key];
    if (value != null && (typeof value !== 'object' || Object.keys(value).length))
      issue(
        diagnostics,
        'feature_not_supported',
        `data.${key}`,
        'This record is kept and written back unchanged, but not evaluated',
        'warning'
      );
  }
  return diagnostics;
}

/** Visit the records of an optional array or record dictionary with their paths. */
function forEachRecord(value, path, diagnostics, visit) {
  if (value == null) return;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) visit(value[index], `${path}[${index}]`);
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) visit(value[key], at(path, key));
  } else issue(diagnostics, 'invalid_collection', path, 'Expected an array or record dictionary');
}

/**
 * Check that a rule endpoint names exactly one base Part and one of its connections.
 * Malformed names and tokens are left to the Rule reader.
 */
function ruleEndpoint(name, token, path, nameKey, connectionKey, bases, diagnostics) {
  let connectionId = null;
  if (Number.isSafeInteger(token)) connectionId = token;
  else if (typeof token === 'string' && /^[+-]?\d+$/.test(token))
    connectionId = integerOrNull(token);
  if (connectionId !== null && connectionId < 0)
    issue(
      diagnostics,
      'invalid_connection_id',
      `${path}.${connectionKey}`,
      'Expected a nonnegative safe integer index'
    );
  if (typeof name !== 'string') return;
  if (!name.length) {
    issue(diagnostics, 'invalid_part_name', `${path}.${nameKey}`, 'Provide an endpoint Part name');
    return;
  }
  const base = bases.get(name);
  if (base?.count !== 1)
    issue(
      diagnostics,
      'unknown_or_ambiguous_part',
      `${path}.${nameKey}`,
      'Endpoint must identify exactly one base Part'
    );
  else if (connectionId !== null && connectionId >= base.connections)
    issue(
      diagnostics,
      'unknown_connection',
      `${path}.${connectionKey}`,
      'Connection ID does not exist on the base Part'
    );
}

/** The reader's integer value of a token, or null when the reader rejects it. */
function integerOrNull(token) {
  try {
    return integerFromData(token, '');
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    return null;
  }
}

/**
 * Check record order and the placed hierarchy with the reader's rules, once every
 * placed record has passed its own checks.
 */
function placedState(data, views, read, diagnostics) {
  const ordered = read('data.aggregated_parts', () =>
    aggregationPartsFromData(data.aggregated_parts, data.aggregated_parts_sequence)
  );
  if (!ordered) return;
  const entries = ordered.map((raw) => views.get(raw));
  const parts = entries.map((entry) => entry.view);
  const stored = data.graph;
  let graph = null;
  if (stored != null && !isRecord(stored))
    issue(diagnostics, 'invalid_graph', 'data.graph', 'Graph must be an adjacency dictionary');
  else if (stored && Object.keys(stored).length)
    graph = read('data.graph', () => Graph.fromData(stored));
  else graph = sequenceGraph(parts);
  if (!graph) return;
  checkPlacedState(parts, graph.graphDictionary, (code, message, index, field) => {
    const path = index < 0 ? 'data.graph' : `${entries[index].path}.${placedFieldKeys[field]}`;
    issue(diagnostics, code, path, message);
  });
}

/**
 * Notes for a Part record that passed its reader checks: collider index ranges,
 * kept values JSON cannot represent, keys the value readers drop, and attribute
 * features the core does not evaluate.
 */
function partNotes(raw, path, diagnostics) {
  for (const key of Object.keys(raw))
    if (!PART_KEYS.has(key) || key === 'field') validateJson(raw[key], at(path, key), diagnostics);
  if (isRecord(raw.geometry)) unretained(raw.geometry, meshKeys, `${path}.geometry`, diagnostics);
  connectionNotes(raw.connections, `${path}.connections`, diagnostics);
  if (raw.collider != null) colliderNotes(raw.collider, `${path}.collider`, diagnostics);
  // A kept additional collider is transformed when new Parts are placed from this
  // record. GH stores sentinel valid_connections in it, so their range is not checked.
  if (raw.add_collider != null) {
    const addPath = `${path}.add_collider`;
    try {
      checkColliderData(raw.add_collider);
      colliderNotes(raw.add_collider, addPath, diagnostics, true);
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      issue(diagnostics, error.code, joinPath(addPath, error.path), error.message);
    }
  }
  (raw.attributes ?? []).forEach((attribute, attributeIndex) => {
    const attributePath = `${path}.attributes[${attributeIndex}]`;
    validateJson(attribute, attributePath, diagnostics);
    if (attribute.class_type === undefined)
      issue(
        diagnostics,
        'missing_class_type',
        `${attributePath}.class_type`,
        'Attribute record has no class_type; it is read and written back as "Attribute"',
        'warning'
      );
    if (![undefined, 'Attribute', 'SmartAttribute'].includes(attribute.class_type)) return;
    attribute.values.forEach((value, valueIndex) => {
      if (value?.type === 'RhinoCommonObject')
        issue(
          diagnostics,
          'native_value_omitted',
          `${attributePath}.values[${valueIndex}]`,
          'The current core omits typed RhinoCommonObject values; the source record remains unchanged',
          'warning'
        );
    });
  });
}

/** Kept Connection keys and dropped plane keys of a checked connections array. */
function connectionNotes(connections, path, diagnostics) {
  connections.forEach((connection, index) => {
    const connectionPath = `${path}[${index}]`;
    for (const key of Object.keys(connection))
      if (!CONNECTION_KEYS.has(key))
        validateJson(connection[key], at(connectionPath, key), diagnostics);
    unretained(connection.plane, planeKeys, `${connectionPath}.plane`, diagnostics);
  });
}

/** Notes for a checked Collider record; valid_connections must name its meshes. */
function colliderNotes(collider, path, diagnostics, isKept = false) {
  for (const key of Object.keys(collider))
    if (!COLLIDER_KEYS.has(key)) validateJson(collider[key], at(path, key), diagnostics);
  collider.geometry.forEach((mesh, index) =>
    unretained(mesh, meshKeys, `${path}.geometry[${index}]`, diagnostics)
  );
  connectionNotes(collider.connections, `${path}.connections`, diagnostics);
  collider.valid_connections.forEach((token, position) => {
    const index = integerFromData(token, '');
    const indexPath = `${path}.valid_connections[${position}]`;
    if (index < 0)
      issue(
        diagnostics,
        'invalid_connection_id',
        indexPath,
        'Expected a nonnegative safe integer collider geometry index'
      );
    else if (!isKept && index >= collider.geometry.length)
      issue(diagnostics, 'unknown_connection', indexPath, 'Collider geometry index does not exist');
  });
}

/** Warn about keys that a value-record reader (plane, mesh) drops. */
function unretained(record, knownKeys, path, diagnostics) {
  for (const key of Object.keys(record)) {
    if (!knownKeys.has(key))
      issue(
        diagnostics,
        'unretained_metadata',
        at(path, key),
        'This model reader does not retain this unknown key; the source record remains unchanged',
        'warning'
      );
  }
}
