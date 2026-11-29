/** WaspJS — Full/Light import diagnostics before reconstruction; JS-specific checks. */
import { ModelError, isExpectedError } from '../contracts/results.js';
import { Plane } from '../core/plane.js';
import { transformFromData } from '../core/transport/matrixData.js';
import { validateRuleReferences } from './rules.js';
import { assertPlaneDataRecord } from './geometry.js';
import { hasErrors, issue, validateJson } from './common.js';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** GH records kept but not evaluated: scalar Fields, inventory and global constraints. */
const unsupportedKeys = ['field', 'catalog', 'global_constraints'];

/** Read a connection index token whole, before a reader's parseInt could truncate it. Not for Part IDs. */
function connectionIndex(value) {
  const number =
    typeof value === 'string' && /^[+-]?\d+$/.exec(value)?.[0] === value ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= 0 ? number : NaN;
}

/** Check active connection indices; Part readers accept integer strings. */
function activeConnections(raw, path, diagnostics) {
  if (!Array.isArray(raw)) {
    issue(diagnostics, 'invalid_connections', path, 'Expected active connection indices');
    return;
  }
  raw.forEach((value, index) => {
    if (!Number.isSafeInteger(connectionIndex(value)))
      issue(
        diagnostics,
        'invalid_connection_id',
        `${path}[${index}]`,
        'Expected a nonnegative safe integer connection index'
      );
  });
}

/** List the records of an array or dictionary with their input paths. */
function records(value, path, diagnostics, isOptional = false) {
  if (value == null && isOptional) return [];
  if (!isRecord(value) && !Array.isArray(value)) {
    issue(diagnostics, 'invalid_collection', path, 'Expected an array or record dictionary');
    return [];
  }
  const entries = Array.isArray(value)
    ? Array.from(value, (item, index) => [index, item])
    : Object.entries(value);
  return entries.map(([key, raw]) => ({ raw, path: `${path}[${JSON.stringify(key)}]` }));
}

/** Warn about unknown keys that the value-record readers (plane, mesh) drop. */
function warnUnretained(raw, known, path, diagnostics) {
  for (const key of Object.keys(raw)) {
    if (!known.has(key))
      issue(
        diagnostics,
        'unretained_metadata',
        `${path}[${JSON.stringify(key)}]`,
        'This model reader does not retain this unknown key; the source record remains unchanged',
        'warning'
      );
  }
}

/** Check a named record; transport names accept any nonempty string. */
function named(raw, path, diagnostics) {
  if (!isRecord(raw)) {
    issue(diagnostics, 'invalid_record', path, 'Expected a record object');
    return false;
  }
  if (typeof raw.name !== 'string' || !raw.name.length)
    issue(diagnostics, 'invalid_name', `${path}.name`, 'Expected a nonempty string name');
  // The Aggregation name dictionary cannot own this prototype setter key.
  if (raw.name === '__proto__')
    issue(
      diagnostics,
      'unsupported_part_name',
      `${path}.name`,
      'This base Part name cannot be represented by the current Aggregation dictionary'
    );
  return true;
}

/** Check inline mesh shape without allocating runtime buffers or requiring solids. */
function meshData(raw, path, diagnostics) {
  if (!isRecord(raw) || !Array.isArray(raw.vertices) || !Array.isArray(raw.faces)) {
    issue(diagnostics, 'invalid_mesh', path, 'Expected vertices/faces arrays');
    return;
  }
  raw.vertices.forEach((vertex, index) => {
    if (
      !Array.isArray(vertex) ||
      vertex.length !== 3 ||
      !vertex.every(
        (coordinate) => Number.isFinite(coordinate) && Number.isFinite(Math.fround(coordinate))
      )
    )
      issue(
        diagnostics,
        'invalid_vertex',
        `${path}.vertices[${index}]`,
        'Expected XYZ coordinates representable by finite Float32 mesh buffers'
      );
  });
  raw.faces.forEach((face, index) => {
    if (
      !Array.isArray(face) ||
      ![3, 4].includes(face.length) ||
      face.some(
        (vertexIndex) =>
          !Number.isSafeInteger(vertexIndex) ||
          vertexIndex < 0 ||
          vertexIndex >= raw.vertices.length
      )
    )
      issue(
        diagnostics,
        'invalid_face',
        `${path}.faces[${index}]`,
        'Expected a triangle/quad of existing vertex indices'
      );
  });
  warnUnretained(raw, new Set(['vertices', 'faces']), path, diagnostics);
}

/** Check Connection records; the Plane reader keeps GH X/Y and an opposite-Z normalization. */
function connections(raw, path, diagnostics) {
  if (!Array.isArray(raw)) {
    issue(diagnostics, 'invalid_connections', path, 'Expected serialized Connections');
    return;
  }
  raw.forEach((connection, index) => {
    const at = `${path}[${index}]`;
    if (!isRecord(connection)) {
      issue(diagnostics, 'invalid_connection', at, 'Expected a Connection record');
      return;
    }
    if (typeof connection.type !== 'string')
      issue(diagnostics, 'invalid_type', `${at}.type`, 'Expected a string type');
    // -1 is the unassigned Connection sentinel; Part readers then assign sequential IDs.
    if (
      connection.id != null &&
      connection.id !== -1 &&
      connection.id !== '-1' &&
      !Number.isSafeInteger(connectionIndex(connection.id))
    ) {
      issue(
        diagnostics,
        'invalid_connection_id',
        `${at}.id`,
        'Expected a nonnegative safe integer connection ID or -1'
      );
    }
    try {
      assertPlaneDataRecord(connection.plane, `${at}.plane`);
      Plane.fromData(connection.plane);
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      issue(diagnostics, 'invalid_plane', `${at}.plane`, error.message);
    }
    if (isRecord(connection.plane))
      warnUnretained(
        connection.plane,
        new Set(['origin', 'xaxis', 'yaxis', 'zaxis']),
        `${at}.plane`,
        diagnostics
      );
  });
}

/**
 * Check a Collider record; empty simple colliders are accepted. A kept additional
 * collider skips the index range check, since GH stores sentinel valid_connections.
 */
function colliderData(raw, path, diagnostics, isKept = false) {
  if (!isRecord(raw)) {
    issue(diagnostics, 'invalid_collider', path, 'Expected a Collider record');
    return;
  }
  if (!Array.isArray(raw.geometry))
    issue(diagnostics, 'invalid_meshes', `${path}.geometry`, 'Expected a mesh array');
  else
    raw.geometry.forEach((mesh, index) =>
      meshData(mesh, `${path}.geometry[${index}]`, diagnostics)
    );
  connections(raw.connections, `${path}.connections`, diagnostics);
  if (!Array.isArray(raw.valid_connections))
    issue(
      diagnostics,
      'invalid_connections',
      `${path}.valid_connections`,
      'Expected connection indices'
    );
  else
    raw.valid_connections.forEach((value, position) => {
      const index = connectionIndex(value);
      const at = `${path}.valid_connections[${position}]`;
      if (!Number.isSafeInteger(index))
        issue(
          diagnostics,
          'invalid_connection_id',
          at,
          'Expected a nonnegative safe integer collider geometry index'
        );
      else if (!isKept && Array.isArray(raw.geometry) && index >= raw.geometry.length)
        issue(diagnostics, 'unknown_connection', at, 'Collider geometry index does not exist');
    });
  for (const key of ['multiple', 'check_all']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean')
      issue(diagnostics, 'invalid_flag', `${path}.${key}`, 'Expected a boolean');
  }
}

/**
 * Reject attribute entries that are not Attribute records; warn about attributes
 * without class_type (written back as "Attribute") and typed RhinoCommonObject
 * values, which the core omits.
 */
function attributeNotes(attributes, path, diagnostics) {
  if (!Array.isArray(attributes)) return;
  attributes.forEach((attribute, attributeIndex) => {
    if (
      !isRecord(attribute) ||
      typeof attribute.name !== 'string' ||
      !Array.isArray(attribute.values) ||
      typeof attribute.transformable !== 'boolean'
    ) {
      issue(
        diagnostics,
        'invalid_attribute',
        `${path}[${attributeIndex}]`,
        'Expected an Attribute record with name, values and transformable'
      );
      return;
    }
    if (attribute.class_type === undefined)
      issue(
        diagnostics,
        'missing_class_type',
        `${path}[${attributeIndex}].class_type`,
        'Attribute record has no class_type; it is read and written back as "Attribute"',
        'warning'
      );
    if (
      [undefined, 'Attribute', 'SmartAttribute'].includes(attribute?.class_type) &&
      Array.isArray(attribute.values)
    ) {
      attribute.values.forEach((value, valueIndex) => {
        if (value?.type === 'RhinoCommonObject')
          issue(
            diagnostics,
            'native_value_omitted',
            `${path}[${attributeIndex}].values[${valueIndex}]`,
            'The current core omits typed RhinoCommonObject values; the source record remains unchanged',
            'warning'
          );
      });
    }
  });
}

/**
 * Check a Part record's structure; Part.fromData does the reconstruction. Part keeps
 * unknown keys, so only nested records warn about unretained metadata.
 */
function partData(raw, path, diagnostics, bases = null) {
  if (!named(raw, path, diagnostics)) return;
  if (!['Part', 'AdvancedPart'].includes(raw.class_type))
    issue(
      diagnostics,
      'unsupported_part',
      `${path}.class_type`,
      'Only Part/AdvancedPart records are supported'
    );
  const matchingBases = bases?.filter((base) => base?.name === raw.name);
  if (Object.hasOwn(raw, 'geometry')) meshData(raw.geometry, `${path}.geometry`, diagnostics);
  else if (!matchingBases || matchingBases.length !== 1)
    issue(
      diagnostics,
      'missing_base',
      `${path}.geometry`,
      'Omitted geometry requires exactly one embedded base Part'
    );
  connections(raw.connections, `${path}.connections`, diagnostics);
  if (raw.collider != null) colliderData(raw.collider, `${path}.collider`, diagnostics);
  // A kept additional collider is transformed when new Parts are placed from this record.
  if (raw.add_collider != null)
    colliderData(raw.add_collider, `${path}.add_collider`, diagnostics, true);
  if (raw.attributes != null && !Array.isArray(raw.attributes))
    issue(diagnostics, 'invalid_attributes', `${path}.attributes`, 'Expected an Attribute array');
  if (raw.children != null && !Array.isArray(raw.children))
    issue(diagnostics, 'invalid_collection', `${path}.children`, 'Expected an array');
  if (raw.active_connections != null)
    activeConnections(raw.active_connections, `${path}.active_connections`, diagnostics);
  for (const key of ['conn_on_parent', 'conn_to_parent']) {
    if (raw[key] != null && !Number.isSafeInteger(connectionIndex(raw[key])))
      issue(
        diagnostics,
        'invalid_connection_id',
        `${path}.${key}`,
        'Expected a nonnegative safe integer connection index or null'
      );
  }
  if (raw.transform != null) {
    try {
      if (!transformFromData(raw.transform).elements.every(Number.isFinite))
        throw new ModelError('Transform components must be finite numbers');
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      issue(diagnostics, 'invalid_transform', `${path}.transform`, error.message);
    }
  }
  if (!Number.isFinite(parseFloat(raw.dim)))
    issue(diagnostics, 'invalid_extent', `${path}.dim`, 'Expected a finite serialized dimension');
  attributeNotes(raw.attributes, `${path}.attributes`, diagnostics);
}

/**
 * Diagnose a Full/Light record before reconstruction; the format is never inferred.
 * @internal
 * @param {{format: unknown, data: unknown}} options
 * @returns {Array<{severity: string, code: string, path: string, message: string}>}
 */
export function validateAggregationImport(options) {
  const diagnostics = [];
  const { format, data } = options;
  if (format === 'compact') {
    issue(
      diagnostics,
      'unsupported_format',
      'format',
      'Compact Save/Load data is not supported; export Full or Light data instead'
    );
    return diagnostics;
  }
  if (format !== 'core')
    issue(diagnostics, 'invalid_format', 'format', 'Choose core (Full/Light) explicitly');
  if (!isRecord(data)) {
    issue(diagnostics, 'invalid_data', 'data', 'Expected a parsed aggregation object');
    return diagnostics;
  }
  validateJson(data, 'data', diagnostics);
  if (hasErrors(diagnostics)) return diagnostics;
  if (format !== 'core') return diagnostics;
  if (
    data.aggregation_name !== undefined ||
    (data.object_type != null && data.object_type !== 'Aggregation')
  )
    issue(diagnostics, 'format_mismatch', 'data', 'Expected Full/Light core aggregation data');
  if (typeof data.name !== 'string')
    issue(diagnostics, 'invalid_name', 'data.name', 'Expected an aggregation name');
  const baseRecords = records(data.parts, 'data.parts', diagnostics, true);
  const bases = baseRecords.map(({ raw }) => raw).filter(isRecord);
  const names = new Set();
  for (const { raw, path } of baseRecords) {
    partData(raw, path, diagnostics);
    if (names.has(raw?.name))
      issue(diagnostics, 'duplicate_name', `${path}.name`, 'Base Part names must be unique');
    names.add(raw?.name);
  }
  const references = bases.map((base) => ({
    name: base.name,
    connections: Array.isArray(base.connections) ? base.connections.map((_, id) => ({ id })) : [],
  }));
  const ruleKeys = { partA: 'part1', connectionA: 'conn1', partB: 'part2', connectionB: 'conn2' };
  for (const { raw, path } of records(data.rules, 'data.rules', diagnostics, true)) {
    if (!isRecord(raw)) {
      issue(diagnostics, 'invalid_rule', path, 'Expected a Rule record');
      continue;
    }
    const ruleIssues = validateRuleReferences({
      partA: raw.part1,
      connectionA: connectionIndex(raw.conn1),
      partB: raw.part2,
      connectionB: connectionIndex(raw.conn2),
      active: raw.active ?? true,
      parts: references,
    });
    for (const diagnostic of ruleIssues)
      diagnostics.push({
        ...diagnostic,
        path:
          diagnostic.path === 'parts'
            ? 'data.parts'
            : `${path}.${ruleKeys[diagnostic.path] ?? diagnostic.path}`,
      });
  }
  for (const { raw, path } of records(
    data.aggregated_parts,
    'data.aggregated_parts',
    diagnostics,
    true
  ))
    partData(raw, path, diagnostics, bases);
  if (data.coll_check != null && typeof data.coll_check !== 'boolean')
    issue(diagnostics, 'invalid_flag', 'data.coll_check', 'Expected a boolean');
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
