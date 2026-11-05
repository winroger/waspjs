/**
 * WaspJS — explicit serialized import and compact-load preparation checks.
 * JS-specific diagnostics; reconstruction/state integrity remain on core readers/loaders.
 */
import { ModelError, isExpectedError } from '../contracts/results.js';
import { Part, AdvancedPart } from '../core/part.js';
import { Rule } from '../core/rule.js';
import { Plane } from '../core/plane.js';
import { assertScalarFieldGrid } from '../core/transport/fieldData.js';
import { assertPositiveRigidTransform } from '../core/geometry/transforms.js';
import { transformFromData } from '../core/transport/matrixData.js';
import { validateRuleCreation } from './rules.js';
import { assertPlaneDataRecord } from './geometry.js';
import { validateCatalogCreation } from './catalogs.js';
import { appendDiagnostics, hasErrors, issue, validateJson } from './common.js';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const partKeys = new Set([
  'class_type',
  'name',
  'id',
  'geometry',
  'field',
  'connections',
  'active_connections',
  'collider',
  'transform',
  'dim',
  'parent',
  'conn_on_parent',
  'conn_to_parent',
  'children',
  'attributes',
  'is_constrained',
  'supports',
  'sub_parts',
  'adjacency_const',
  'orientation_const',
  'hierarchy_level',
]);

/** @internal Check the complete token before legacy readers can truncate it. Not for Part IDs. */
function connectionIndex(value, allowString = true) {
  const number =
    typeof value === 'string' && allowString && /^[+-]?\d+$/.exec(value)?.[0] === value
      ? Number(value)
      : value;
  return Number.isSafeInteger(number) && number >= 0 ? number : NaN;
}

/** @internal Core Part readers accept integer strings; compact active slots remain numeric. */
function activeConnections(raw, path, diagnostics, allowString = true) {
  if (!Array.isArray(raw)) {
    issue(diagnostics, 'invalid_connections', path, 'Expected active connection indices');
    return;
  }
  raw.forEach((value, i) => {
    if (!Number.isSafeInteger(connectionIndex(value, allowString)))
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

/** @internal Existing readers do not preserve unknown plain Part/Connection/Rule keys. */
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

/** @internal Retain empty simple colliders on legacy import; no authoring fallback policy. */
function colliderData(raw, path, diagnostics) {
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
      else if (Array.isArray(raw.geometry) && index >= raw.geometry.length)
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

/** @internal Structural independent errors; actual reconstruction remains on Part.fromData. */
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
  if (raw.class_type === 'AdvancedPart' && raw.add_collider != null)
    colliderData(raw.add_collider, `${path}.add_collider`, diagnostics);
  for (const key of ['supports', 'sub_parts', 'adjacency_const', 'orientation_const']) {
    if (raw[key] !== undefined && (!Array.isArray(raw[key]) || raw[key].length))
      issue(
        diagnostics,
        'unsupported_constraint',
        `${path}.${key}`,
        'Only empty constraint/hierarchy collections are supported'
      );
  }
  if (raw.hierarchy_level != null && raw.hierarchy_level !== 0)
    issue(
      diagnostics,
      'unsupported_hierarchy',
      `${path}.hierarchy_level`,
      'Only hierarchy level zero is supported'
    );
  if (raw.class_type === 'Part' && raw.is_constrained)
    issue(
      diagnostics,
      'unsupported_constraint',
      `${path}.is_constrained`,
      'Constrained plain Parts are unsupported'
    );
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
  if (raw.class_type !== 'AdvancedPart') warnUnretained(raw, partKeys, path, diagnostics);
}

/** @internal Serialized Field contract, without creator naming/budget restrictions or mesh allocation. */
function fieldData(raw, path, diagnostics) {
  if (!object(raw)) {
    issue(diagnostics, 'invalid_field', path, 'Expected a Field record');
    return;
  }
  if (raw.name !== null && (typeof raw.name !== 'string' || !raw.name.length))
    issue(diagnostics, 'invalid_name', `${path}.name`, 'Expected a nonempty name or null');
  try {
    if (!Array.isArray(raw.pts) || raw.pts.some((p) => !Array.isArray(p)))
      throw new ModelError('Expected serialized XYZ points');
    assertPlaneDataRecord(raw.plane, 'plane');
    assertScalarFieldGrid(raw.pts, raw.count, raw.resolution, Plane.fromData(raw.plane));
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    issue(diagnostics, 'invalid_grid', path + (error.path ? '.' + error.path : ''), error.message);
  }
  if (
    !Array.isArray(raw.values) ||
    (raw.values.length &&
      (raw.values.length !== raw.pts?.length || raw.values.some((v) => !Number.isFinite(v))))
  )
    issue(
      diagnostics,
      'invalid_scalar',
      `${path}.values`,
      'Expected empty samples or one finite scalar per point'
    );
  if (!Array.isArray(raw.boundaries))
    issue(diagnostics, 'invalid_boundaries', `${path}.boundaries`, 'Expected boundary meshes');
  else raw.boundaries.forEach((m, i) => meshData(m, `${path}.boundaries[${i}]`, diagnostics));
}

/** @internal Explicit compact inputs, also used by the existing throwing loader. */
export function validateCompactLoadInputs(data, baseParts, rules, tolerance) {
  const diagnostics = [];
  if (!object(data) || !object(data.parts))
    issue(
      diagnostics,
      'invalid_compact',
      'data.parts',
      'Compact load requires a keyed parts dictionary'
    );
  if (!Array.isArray(baseParts))
    issue(diagnostics, 'invalid_parts', 'baseParts', 'Provide external runtime base Parts');
  if (!Array.isArray(rules))
    issue(diagnostics, 'invalid_rules', 'rules', 'Provide external runtime Rules');
  if (!Number.isFinite(tolerance) || tolerance <= 0)
    issue(diagnostics, 'invalid_tolerance', 'tolerance', 'Invalid compact load tolerance');
  if (Array.isArray(baseParts)) {
    const seen = new Set();
    for (let i = 0; i < baseParts.length; i++) {
      const part = baseParts[i];
      if (
        !(part instanceof Part) ||
        typeof part.name !== 'string' ||
        !part.name.length ||
        seen.has(part.name)
      )
        issue(
          diagnostics,
          'invalid_base',
          `baseParts[${i}]`,
          'Expected uniquely named runtime base Parts'
        );
      if (
        part instanceof AdvancedPart &&
        object(data?.parts) &&
        Object.values(data.parts).some((raw) => raw?.name === part.name)
      )
        issue(
          diagnostics,
          'unsupported_part',
          `baseParts[${i}]`,
          'AdvancedPart compact loading is not implemented; use full/light core data'
        );
      seen.add(part?.name);
    }
  }
  if (object(data?.parts) && Array.isArray(baseParts))
    Object.entries(data.parts).forEach(([id, raw]) => {
      if (!baseParts.some((p) => p?.name === raw?.name))
        issue(
          diagnostics,
          'missing_base',
          `data.parts[${JSON.stringify(id)}].name`,
          `Missing base part for ${raw?.name}`
        );
    });
  if (Array.isArray(rules))
    rules.forEach((rule, i) => {
      if (!(rule instanceof Rule))
        issue(diagnostics, 'invalid_rule', `rules[${i}]`, 'Expected a runtime Rule');
      else
        appendDiagnostics(
          diagnostics,
          validateRuleCreation({ ...rule, active: rule.active ?? true, parts: baseParts }),
          `rules[${i}]`
        );
    });
  return diagnostics;
}

/** @internal Choose no format implicitly; validate records before invoking a reconstructing reader. */
export function validateAggregationImport(options) {
  const diagnostics = [],
    { format, data } = options;
  if (!['core', 'compact'].includes(format))
    issue(
      diagnostics,
      'invalid_format',
      'format',
      'Choose core (Full/Light) or compact explicitly'
    );
  if (!object(data)) {
    issue(diagnostics, 'invalid_data', 'data', 'Expected a parsed aggregation object');
    return diagnostics;
  }
  validateJson(data, 'data', diagnostics);
  if (hasErrors(diagnostics)) return diagnostics;
  if (format === 'compact') {
    diagnostics.push(
      ...validateCompactLoadInputs(
        data,
        options.baseParts,
        options.rules,
        options.tolerance ?? 0.002
      )
    );
    if (options.seed != null && !Number.isFinite(options.seed))
      issue(diagnostics, 'invalid_seed', 'seed', 'Expected a finite numeric seed or null');
    if (data.object_type != null || typeof data.aggregation_name !== 'string')
      issue(
        diagnostics,
        'format_mismatch',
        'data',
        'Expected compact aggregation_name/parts data without a core object_type'
      );
    for (const { raw, path } of records(data.parts, 'data.parts', diagnostics)) {
      if (!named(raw, path, diagnostics)) continue;
      if (raw.is_constrained)
        issue(
          diagnostics,
          'unsupported_constraint',
          `${path}.is_constrained`,
          'Constrained compact parts are not implemented'
        );
      activeConnections(raw.active_connections, `${path}.active_connections`, diagnostics, false);
      if (raw.children != null) {
        if (!Array.isArray(raw.children))
          issue(diagnostics, 'invalid_collection', `${path}.children`, 'Expected child Part IDs');
        else
          raw.children.forEach((child, i) => {
            // Part references allow textual IDs and signed integer tokens, not Connection indices.
            const id =
              typeof child === 'string' && /^[+-]?\d+$/.test(child) ? Number(child) : child;
            if (
              !(
                (typeof id === 'number' && Number.isSafeInteger(id)) ||
                (typeof id === 'string' && id.length > 0)
              )
            )
              issue(
                diagnostics,
                'invalid_part_id',
                `${path}.children[${i}]`,
                'Expected a safe integer or nonempty textual Part ID'
              );
          });
      }
      try {
        if (!object(raw.transform)) throw new ModelError('Expected a transform record');
        assertPositiveRigidTransform(transformFromData(raw.transform), 'Compact load');
      } catch (error) {
        if (!isExpectedError(error)) throw error;
        issue(diagnostics, 'invalid_transform', `${path}.transform`, error.message);
      }
      warnUnretained(
        raw,
        new Set([
          'name',
          'transform',
          'parent',
          'children',
          'active_connections',
          'is_constrained',
        ]),
        path,
        diagnostics
      );
    }
    warnUnretained(data, new Set(['aggregation_name', 'parts']), 'data', diagnostics);
    return diagnostics;
  }
  if (format !== 'core') return diagnostics;
  for (const key of ['baseParts', 'rules', 'seed', 'tolerance']) {
    if (Object.hasOwn(options, key))
      issue(diagnostics, 'unsupported_option', key, 'This option is only used by compact imports');
  }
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
  const mode = Number(data.mode ?? 0),
    fields = data.field ?? [];
  if (data.coll_check != null && typeof data.coll_check !== 'boolean')
    issue(diagnostics, 'invalid_flag', 'data.coll_check', 'Expected a boolean');
  if (![0, 1].includes(mode))
    issue(diagnostics, 'unsupported_mode', 'data.mode', 'Only modes 0 and 1 are implemented');
  if (
    data.global_constraints != null &&
    (!Array.isArray(data.global_constraints) || data.global_constraints.length)
  )
    issue(
      diagnostics,
      'unsupported_constraint',
      'data.global_constraints',
      'Global constraints are not implemented'
    );
  if (!Array.isArray(fields))
    issue(diagnostics, 'invalid_fields', 'data.field', 'Expected serialized Fields');
  else {
    const names = new Set();
    fields.forEach((f, i) => {
      const at = `data.field[${i}]`;
      fieldData(f, at, diagnostics);
      if (typeof f?.name !== 'string' || !f.name.length || names.has(f.name))
        issue(
          diagnostics,
          'invalid_field_name',
          `${at}.name`,
          'Aggregation Field names must be unique nonempty strings'
        );
      names.add(f?.name);
    });
    if (fields.length && mode !== 0)
      issue(diagnostics, 'unsupported_field_mode', 'data.mode', 'Fields require mode 0');
    if (fields.length && data.catalog != null)
      issue(
        diagnostics,
        'unsupported_field_catalog',
        'data.catalog',
        'Fields with inventory are not implemented'
      );
    if (fields.length > 1)
      baseRecords.forEach(({ raw, path }) => {
        if (raw?.field != null && !names.has(raw.field))
          issue(diagnostics, 'unknown_field', `${path}.field`, 'Unknown Field channel');
      });
  }
  if (data.catalog != null) {
    const c = data.catalog;
    if (
      !object(c) ||
      !Array.isArray(c.parts) ||
      !Array.isArray(c.amounts) ||
      c.parts.length !== c.amounts.length
    )
      issue(
        diagnostics,
        'invalid_catalog',
        'data.catalog',
        'Expected matching inventory names and amounts'
      );
    else if (c.parts.length) {
      appendDiagnostics(
        diagnostics,
        validateCatalogCreation(
          c.parts.map((name) => ({ name })),
          c.amounts,
          c.is_limited,
          c.is_adaptive
        ),
        'data.catalog'
      );
      c.parts.forEach((name, i) => {
        if (refs.filter((p) => p.name === name).length !== 1)
          issue(
            diagnostics,
            'unknown_part',
            `data.catalog.parts[${i}]`,
            'Unknown inventory Part name'
          );
      });
    }
    if (mode !== 0)
      issue(diagnostics, 'unsupported_catalog_mode', 'data.mode', 'Inventory requires mode 0');
  }
  return diagnostics;
}
