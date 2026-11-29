/**
 * WaspJS — explicit serialized Full/Light import checks.
 * JS-specific diagnostics; reconstruction/state integrity remain on core readers.
 */
import { ModelError, isExpectedError } from '../contracts/results.js';
import { Plane } from '../core/plane.js';
import { transformFromData } from '../core/transport/matrixData.js';
import { validateRuleCreation } from './rules.js';
import { assertPlaneDataRecord } from './geometry.js';
import { hasErrors, issue, validateJson } from './common.js';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// GH records kept but not evaluated: scalar Fields, inventory and global constraints.
const unsupportedKeys = ['field', 'catalog', 'global_constraints'];

/** @internal Check the complete token before legacy readers can truncate it. Not for Part IDs. */
function connectionIndex(value) {
  const number =
    typeof value === 'string' && /^[+-]?\d+$/.exec(value)?.[0] === value ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= 0 ? number : NaN;
}

/** @internal Core Part readers accept integer strings. */
function activeConnections(raw, path, diagnostics) {
  if (!Array.isArray(raw)) {
    issue(diagnostics, 'invalid_connections', path, 'Expected active connection indices');
    return;
  }
  raw.forEach((value, i) => {
    if (!Number.isSafeInteger(connectionIndex(value)))
      issue(
        diagnostics,
        'invalid_connection_id',
        `${path}[${i}]`,
        'Expected a nonnegative safe integer connection index'
      );
  });
}

/** @internal Preserve array/dictionary records and their actual input paths. */
function records(value, path, diagnostics, optional = false) {
  if (value == null && optional) return [];
  if (!object(value) && !Array.isArray(value)) {
    issue(diagnostics, 'invalid_collection', path, 'Expected an array or record dictionary');
    return [];
  }
  return (Array.isArray(value) ? Array.from(value, (v, i) => [i, v]) : Object.entries(value)).map(
    ([key, raw]) => ({ raw, path: `${path}[${JSON.stringify(key)}]` })
  );
}

/** @internal Existing readers do not preserve unknown Connection/Collider/Rule/mesh keys. */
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

/** @internal Transport names preserve legacy grammar; authoring-only restrictions do not apply. */
function named(raw, path, diagnostics) {
  if (!object(raw)) {
    issue(diagnostics, 'invalid_record', path, 'Expected a record object');
    return false;
  }
  if (typeof raw.name !== 'string' || !raw.name.length)
    issue(diagnostics, 'invalid_name', `${path}.name`, 'Expected a nonempty string name');
  // The current Aggregation name dictionary cannot own this prototype setter key.
  if (raw.name === '__proto__')
    issue(
      diagnostics,
      'unsupported_part_name',
      `${path}.name`,
      'This base Part name cannot be represented by the current Aggregation dictionary'
    );
  return true;
}

/** @internal Check inline mesh shape without allocating runtime buffers or requiring solids. */
function meshData(raw, path, diagnostics) {
  if (!object(raw) || !Array.isArray(raw.vertices) || !Array.isArray(raw.faces)) {
    issue(diagnostics, 'invalid_mesh', path, 'Expected vertices/faces arrays');
    return;
  }
  raw.vertices.forEach((v, i) => {
    if (
      !Array.isArray(v) ||
      v.length !== 3 ||
      !v.every((n) => Number.isFinite(n) && Number.isFinite(Math.fround(n)))
    )
      issue(
        diagnostics,
        'invalid_vertex',
        `${path}.vertices[${i}]`,
        'Expected XYZ coordinates representable by finite Float32 mesh buffers'
      );
  });
  raw.faces.forEach((face, i) => {
    if (
      !Array.isArray(face) ||
      ![3, 4].includes(face.length) ||
      face.some((n) => !Number.isSafeInteger(n) || n < 0 || n >= raw.vertices.length)
    )
      issue(
        diagnostics,
        'invalid_face',
        `${path}.faces[${i}]`,
        'Expected a triangle/quad of existing vertex indices'
      );
  });
  warnUnretained(raw, new Set(['vertices', 'faces']), path, diagnostics);
}

/** @internal Plane reader keeps GH X/Y and legacy opposite-Z normalization. */
function connections(raw, path, diagnostics) {
  if (!Array.isArray(raw)) {
    issue(diagnostics, 'invalid_connections', path, 'Expected serialized Connections');
    return;
  }
  raw.forEach((c, i) => {
    const at = `${path}[${i}]`;
    if (!object(c)) {
      issue(diagnostics, 'invalid_connection', at, 'Expected a Connection record');
      return;
    }
    if (typeof c.type !== 'string')
      issue(diagnostics, 'invalid_type', `${at}.type`, 'Expected a string type');
    // -1 is the unassigned Connection sentinel; Part readers subsequently assign sequential IDs.
    if (
      c.id != null &&
      c.id !== -1 &&
      c.id !== '-1' &&
      !Number.isSafeInteger(connectionIndex(c.id))
    ) {
      issue(
        diagnostics,
        'invalid_connection_id',
        `${at}.id`,
        'Expected a nonnegative safe integer connection ID or -1'
      );
    }
    try {
      assertPlaneDataRecord(c.plane, `${at}.plane`);
      Plane.fromData(c.plane);
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      issue(diagnostics, 'invalid_plane', `${at}.plane`, error.message);
    }
    if (object(c.plane))
      warnUnretained(
        c.plane,
        new Set(['origin', 'xaxis', 'yaxis', 'zaxis']),
        `${at}.plane`,
        diagnostics
      );
    warnUnretained(c, new Set(['plane', 'type', 'part', 'id']), at, diagnostics);
  });
}

/**
 * @internal Retain empty simple colliders on legacy import; no authoring fallback policy.
 * A kept additional collider skips the index range check: GH stores sentinel valid_connections.
 */
function colliderData(raw, path, diagnostics, kept = false) {
  if (!object(raw)) {
    issue(diagnostics, 'invalid_collider', path, 'Expected a Collider record');
    return;
  }
  if (!Array.isArray(raw.geometry))
    issue(diagnostics, 'invalid_meshes', `${path}.geometry`, 'Expected a mesh array');
  else raw.geometry.forEach((m, i) => meshData(m, `${path}.geometry[${i}]`, diagnostics));
  connections(raw.connections, `${path}.connections`, diagnostics);
  if (!Array.isArray(raw.valid_connections))
    issue(
      diagnostics,
      'invalid_connections',
      `${path}.valid_connections`,
      'Expected connection indices'
    );
  else
    raw.valid_connections.forEach((value, i) => {
      const index = connectionIndex(value),
        at = `${path}.valid_connections[${i}]`;
      if (!Number.isSafeInteger(index))
        issue(
          diagnostics,
          'invalid_connection_id',
          at,
          'Expected a nonnegative safe integer collider geometry index'
        );
      else if (!kept && Array.isArray(raw.geometry) && index >= raw.geometry.length)
        issue(diagnostics, 'unknown_connection', at, 'Collider geometry index does not exist');
    });
  for (const key of ['multiple', 'check_all']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean')
      issue(diagnostics, 'invalid_flag', `${path}.${key}`, 'Expected a boolean');
  }
  warnUnretained(
    raw,
    new Set(['geometry', 'multiple', 'check_all', 'connections', 'valid_connections']),
    path,
    diagnostics
  );
}

/** @internal Warn only about declared typed native values actually affected by the existing policy. */
function nativeOmissions(attributes, path, diagnostics) {
  if (!Array.isArray(attributes)) return;
  attributes.forEach((attribute, i) => {
    if (
      ['Attribute', 'SmartAttribute'].includes(attribute?.class_type) &&
      Array.isArray(attribute.values)
    ) {
      attribute.values.forEach((value, j) => {
        if (value?.type === 'RhinoCommonObject')
          issue(
            diagnostics,
            'native_value_omitted',
            `${path}[${i}].values[${j}]`,
            'The current core omits typed RhinoCommonObject values; the source record remains unchanged',
            'warning'
          );
      });
    }
  });
}

/**
 * @internal Structural independent errors; actual reconstruction remains on Part.fromData.
 * Part keeps unknown keys, so only nested records warn about unretained metadata.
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
  const base = bases?.filter((p) => p?.name === raw.name);
  if (Object.hasOwn(raw, 'geometry')) meshData(raw.geometry, `${path}.geometry`, diagnostics);
  else if (!base || base.length !== 1)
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
  nativeOmissions(raw.attributes, `${path}.attributes`, diagnostics);
}

/** @internal Choose no format implicitly; validate records before invoking a reconstructing reader. */
export function validateAggregationImport(options) {
  const diagnostics = [],
    { format, data } = options;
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
  if (!object(data)) {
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
  const bases = baseRecords.map(({ raw }) => raw),
    seen = new Set();
  for (const { raw, path } of baseRecords) {
    partData(raw, path, diagnostics);
    if (seen.has(raw?.name))
      issue(diagnostics, 'duplicate_name', `${path}.name`, 'Base Part names must be unique');
    seen.add(raw?.name);
  }
  const refs = bases.filter(object).map((p) => ({
    name: p.name,
    connections: Array.isArray(p.connections) ? p.connections.map((_, id) => ({ id })) : [],
  }));
  for (const { raw, path } of records(data.rules, 'data.rules', diagnostics, true)) {
    if (!object(raw)) {
      issue(diagnostics, 'invalid_rule', path, 'Expected a Rule record');
      continue;
    }
    const ruleIssues = validateRuleCreation({
      partA: raw.part1,
      connectionA: connectionIndex(raw.conn1),
      partB: raw.part2,
      connectionB: connectionIndex(raw.conn2),
      active: raw.active ?? true,
      parts: refs,
    });
    const keys = { partA: 'part1', connectionA: 'conn1', partB: 'part2', connectionB: 'conn2' };
    ruleIssues.forEach((d) =>
      diagnostics.push({
        ...d,
        path: d.path === 'parts' ? 'data.parts' : `${path}.${keys[d.path] ?? d.path}`,
      })
    );
    warnUnretained(raw, new Set(['part1', 'conn1', 'part2', 'conn2', 'active']), path, diagnostics);
  }
  for (const { raw, path } of records(
    data.aggregated_parts,
    'data.aggregated_parts',
    diagnostics,
    true
  ))
    partData(raw, path, diagnostics, bases.filter(object));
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
