/** WaspJS — pose-first simultaneous replacement; JS extension, existing library only. */
import { connectionMapping } from './geometry/connectionMapping.js';
import {
  assertPositiveRigidTransform,
  planeToPlane,
  relativeTransform,
} from './geometry/transforms.js';
import { transformAttributes } from './attributes.js';
import {
  branchIds,
  placedPart,
  editAssembly,
  transformInstance,
  assertEditState,
} from './aggregationEditing.js';
import { supportedMode } from './aggregationMode.js';
import { AdvancedPart } from './part.js';
import { ModelError, isExpectedError, success, failure } from '../contracts/results.js';

function tolerances(options) {
  const distance = options.positionTolerance ?? 1e-6,
    angle = options.angularTolerance ?? 1e-6;
  if (
    !Number.isFinite(distance) ||
    distance < 0 ||
    !Number.isFinite(angle) ||
    angle < 0 ||
    angle >= Math.PI
  )
    throw new ModelError('Invalid frame tolerances', 'invalid_tolerance');
  return { distance, angle };
}

function replacementStock(assembly, replacements) {
  const catalog = assembly._getCatalog()?.copy() ?? null;
  if (!catalog) return null;
  const ordered = assembly.aggregatedParts.filter(
    (p) => replacements.has(p.id) && replacements.get(p.id) !== p.name
  );
  for (const part of ordered) if (catalog.parts.includes(part.name)) catalog.update(part.name, 1);
  for (const part of ordered) {
    const name = replacements.get(part.id);
    if (!catalog.canConsume(name))
      throw new ModelError('Replacement unavailable in inventory', 'unavailable_part');
    catalog.update(name, -1);
  }
  return catalog;
}

/** Authoritative topology/frame evaluation, shared by preview and full commit. No meshes are copied. @internal */
function prepareReplacement(assembly, replacements, options) {
  supportedMode(assembly.mode);
  assertEditState(assembly);
  if (!(replacements instanceof Map) || !replacements.size)
    throw new ModelError(
      'Provide a nonempty placed-ID to existing-definition Map',
      'invalid_replacements'
    );
  const allowed = [
    'connectionMappings',
    'rootAnchors',
    'fixedContacts',
    'positionTolerance',
    'angularTolerance',
    'allowTypeChange',
    'attributes',
  ];
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).some((k) => !allowed.includes(k))
  )
    throw new ModelError('Unsupported replacement options', 'invalid_options');
  const { distance, angle } = tolerances(options);
  const mappings = options.connectionMappings ?? new Map(),
    anchors = options.rootAnchors ?? new Map();
  if (
    !(mappings instanceof Map) ||
    !(anchors instanceof Map) ||
    (options.allowTypeChange !== undefined && typeof options.allowTypeChange !== 'boolean')
  )
    throw new ModelError(
      'Expected connection/anchor Maps and a boolean type-change policy',
      'invalid_options'
    );
  const attributes = options.attributes ?? 'instance';
  if (!['instance', 'definition'].includes(attributes))
    throw new ModelError('Choose instance or definition attributes', 'invalid_options');
  const affected = new Set(),
    changed = new Set();
  for (const [id, name] of replacements) {
    const part = placedPart(assembly, id);
    if (typeof name !== 'string' || !Object.hasOwn(assembly.parts, name))
      throw new ModelError('Unknown replacement definition', 'unknown_part');
    if (part.constructor !== assembly.parts[name].constructor)
      throw new ModelError('Replacement must retain the Part class', 'incompatible_part_class');
    if (part instanceof AdvancedPart) part._assertSupported();
    if (assembly.parts[name] instanceof AdvancedPart) assembly.parts[name]._assertSupported();
    if (part.name !== name) {
      changed.add(id);
      for (const member of branchIds(assembly, id, true)) affected.add(member);
    }
  }
  const maps = new Map();
  for (const part of assembly.aggregatedParts.filter((p) => affected.has(p.id))) {
    const target = assembly.parts[replacements.get(part.id) ?? part.name];
    maps.set(
      part.id,
      changed.has(part.id)
        ? connectionMapping(
            assembly.parts[part.name],
            target,
            mappings.get(part.id) ?? null,
            angle,
            options.allowTypeChange ?? false
          )
        : new Map(part.connections.map((c) => [c.id, c.id]))
    );
  }
  for (const id of mappings.keys())
    if (!changed.has(id))
      throw new ModelError(
        'Connection mapping does not reference a changed Part',
        'invalid_mapping'
      );
  for (const id of anchors.keys())
    if (!changed.has(id) || placedPart(assembly, id).parent !== null)
      throw new ModelError('Root anchor must reference a changed root', 'invalid_anchor');
  const mapId = (id, connection) => {
    const result = maps.get(id)?.get(connection);
    if (result === undefined)
      throw new ModelError('Missing connection correspondence', 'missing_mapping');
    return result;
  };
  const records = new Map(),
    visiting = new Set();
  const visit = (old) => {
    if (records.has(old.id)) return records.get(old.id);
    if (visiting.has(old.id)) throw new ModelError('Cyclic assembly');
    visiting.add(old.id);
    const replaced = changed.has(old.id),
      base = replaced ? assembly.parts[replacements.get(old.id)] : old;
    assertPositiveRigidTransform(base.transformation, 'Part reference pose');
    let delta,
      onParent = null,
      toParent = null;
    if (old.parent === null) {
      if (replaced) {
        const anchor = anchors.get(old.id);
        if (!Number.isInteger(anchor) || !old.connections[anchor])
          throw new ModelError(
            'Choose an existing connection to anchor the changed root',
            'missing_anchor'
          );
        delta = planeToPlane(
          base.connections[mapId(old.id, anchor)].plane,
          old.connections[anchor].plane
        );
      } else delta = relativeTransform(old.transformation, base.transformation);
    } else {
      const parent = visit(placedPart(assembly, old.parent));
      onParent = mapId(old.parent, old.connOnParent);
      toParent = mapId(old.id, old.connToParent);
      delta = planeToPlane(
        base.connections[toParent].flipPlane,
        parent.connections[onParent].plane
      );
    }
    assertPositiveRigidTransform(delta, 'Replacement placement');
    const connections = base.connections.map((c) => c.transform(delta));
    for (const [i, connection] of connections.entries()) {
      if (replaced) connection.generateRulesTable(assembly.rules);
      else {
        connection.rulesTable = [...old.connections[i].rulesTable];
        connection.activeRules = [...old.connections[i].activeRules];
      }
    }
    const used = new Set(maps.get(old.id).values());
    const active = [
      ...old.activeConnections.map((i) => mapId(old.id, i)),
      ...connections.filter((c) => !used.has(c.id)).map((c) => c.id),
    ];
    const record = {
      old,
      base,
      replaced,
      delta,
      connections,
      activeConnections: active,
      pose: delta.clone().multiply(base.transformation),
      onParent,
      toParent,
      mapping: maps.get(old.id),
    };
    if (old.parent !== null) {
      const parent = records.get(old.parent),
        connection = parent.connections[onParent];
      if (
        !connection.activeRules.some((i) => {
          const rule = connection.rulesTable[i];
          return rule?.partB === base.name && rule.connectionB === toParent;
        })
      )
        throw new ModelError(
          'Final replacement joint has no usable directed rule',
          'unavailable_connection',
          `parts.${old.id}`
        );
    }
    records.set(old.id, record);
    visiting.delete(old.id);
    return record;
  };
  for (const part of assembly.aggregatedParts) if (affected.has(part.id)) visit(part);
  if (!Array.isArray(options.fixedContacts ?? []))
    throw new ModelError('Provide fixed-contact references', 'invalid_contacts');
  for (const contact of options.fixedContacts ?? []) {
    const old = placedPart(assembly, contact?.partId),
      original = old.connections[contact?.connectionId];
    if (!original) throw new ModelError('Unknown fixed-contact connection', 'invalid_contacts');
    const next = records.has(old.id)
      ? records.get(old.id).connections[mapId(old.id, contact.connectionId)]
      : original;
    if (
      next.type !== original.type ||
      next.plane.origin.distanceTo(original.plane.origin) > distance ||
      next.plane.xAxis.angleTo(original.plane.xAxis) > angle ||
      next.plane.zAxis.angleTo(original.plane.zAxis) > angle
    )
      throw new ModelError(
        'Replacement would break a caller-supplied fixed contact',
        'fixed_contact',
        `parts.${old.id}`
      );
  }
  return { records, changed, attributes, catalog: replacementStock(assembly, replacements) };
}

/** Public frame-only result has independent poses/frames, never a second Part model. @internal */
export function replacementPreview(assembly, replacements, options = {}) {
  try {
    const { records, changed } = prepareReplacement(assembly, replacements, options);
    return success({
      geometryChecked: false,
      replacedIds: [...changed],
      placements: [...records.values()].map((r) => ({
        partId: r.old.id,
        partName: r.base.name,
        parentId: r.old.parent,
        parentConnectionId: r.onParent,
        childConnectionId: r.toParent,
        transform: r.pose.clone(),
        connections: r.connections.map((c) => ({
          connectionId: c.id,
          type: c.type,
          plane: c.plane.clone(),
        })),
      })),
    });
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    return failure(error.code, error.message, error.path);
  }
}

/** Materialize the same evaluated frames, then validate complete edited geometry before commit. @internal */
export function replaceParts(assembly, replacements, options = {}) {
  return editAssembly(assembly, (context) => {
    const { stage } = context;
    const plan = prepareReplacement(stage, replacements, options);
    stage.catalog = plan.catalog;
    for (const record of plan.records.values()) {
      const { old, base, delta, replaced } = record;
      const copy = transformInstance(base, delta);
      if (replaced && plan.attributes === 'instance') {
        copy.attributes = transformAttributes(
          old.attributes,
          relativeTransform(record.pose, old.transformation)
        );
        copy.attributes = copy.attributes.map((attribute) => {
          if (attribute?.class_type !== 'SmartAttribute') return attribute;
          return {
            ...attribute,
            connections: attribute.connections.map((connection) => {
              const id = record.mapping.get(Number(connection.id));
              if (id === undefined)
                throw new ModelError(
                  'SmartAttribute refers to an unmapped connection',
                  'invalid_attribute_mapping'
                );
              return { ...connection, id, part: base.name };
            }),
          };
        });
        if (old._extraData !== undefined && copy._extraData !== undefined)
          copy._extraData = globalThis.structuredClone(old._extraData);
      }
      copy.id = old.id;
      copy.parent = old.parent;
      copy.children = [...old.children];
      copy.connOnParent = record.onParent;
      copy.connToParent = record.toParent;
      copy.activeConnections = [...record.activeConnections];
      copy.connections.forEach((connection, i) => {
        connection.rulesTable = [...record.connections[i].rulesTable];
        connection.activeRules = [...record.connections[i].activeRules];
      });
      context.replace(copy);
    }
    const ids = [...plan.records.keys()];
    context.checkGeometry(ids);
    return {
      parts: ids.map((id) => placedPart(stage, id)),
      replacedIds: [...plan.changed],
      movedIds: ids,
    };
  });
}
