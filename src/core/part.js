/** WaspJS — Part definitions and placed instances. GH counterpart: core/parts.py. */
import * as THREE from 'three';

import { ModelError } from '../contracts/results.js';
import { Attribute } from './attributes.js';
import { Collider, checkColliderData } from './collider.js';
import { Connection } from './connection.js';
import { copyMesh, localMatrix, meshAreaCentroid, transformMesh } from './geometry/meshes.js';
import { relativeTransform } from './geometry/transforms.js';
import { RuleIndex } from './ruleIndex.js';
import { idFromData } from './transport/aggregationData.js';
import { transformFromData, transformToData } from './transport/matrixData.js';
import { meshArraysFromData, meshFromData, meshToData } from './transport/meshData.js';
import {
  copyExtra,
  integerFromData,
  numberFromData,
  readNested,
  splitRecord,
} from './transport/records.js';

/**
 * Wire keys read by Part.fromData. class_type stays with the kept keys, so an
 * AdvancedPart discriminator and its AdvancedPart-only keys are written back. @internal
 */
export const KNOWN_KEYS = new Set([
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
]);

/** Record classes Part.fromData accepts; AdvancedPart is kept as data only. */
const PART_CLASSES = ['Part', 'AdvancedPart'];

/** Represents a single placeable part with geometry, connections, collider and attributes. */
export class Part {
  /**
   * Assign owners and sequential IDs to the supplied Connection objects, keeping
   * their references as GH Part.__init__ does. The mesh and collider are kept;
   * attributes are copied.
   * @param {string} name
   * @param {THREE.Mesh} geometry
   * @param {Connection[]} connections
   * @param {Collider|null} [collider=null] Required for copy, transform, placement and toData
   * @param {Attribute[]} [attributes=[]]
   * @param {number|null} [dim=null] Explicit size, or null for the primary-collider radius
   * @param {number|string|null} [id=null]
   * @param {unknown} [field=null] Field-channel metadata, written back unchanged
   * @throws {ModelError} An attribute is not an Attribute instance, or dim cannot be computed
   */
  constructor(
    name,
    geometry,
    connections,
    collider = null,
    attributes = [],
    dim = null,
    id = null,
    field = null
  ) {
    this.name = name;
    this.id = id;
    this.geo = geometry;
    this.field = field;

    this.connections = connections.map((connection, index) => {
      connection.part = name;
      connection.id = index;
      return connection;
    });
    this.activeConnections = this.connections.map((_, index) => index);

    this.transformation = new THREE.Matrix4();

    const { center, dim: computedDim } = computeCenterAndDim(geometry, collider, dim === null);
    this.center = center;
    this.collider = collider;
    this.dim = dim !== null ? dim : computedDim;

    /** @type {number|string|null} Parent Part ID; null for a root */
    this.parent = null;
    /** @type {number|null} Parent connection index of the joint */
    this.connOnParent = null;
    /** @type {number|null} Own connection index of the joint */
    this.connToParent = null;
    /** @type {Array<number|string>} Child Part IDs */
    this.children = [];

    this.attributes = attributes.map((attribute) => {
      if (!(attribute instanceof Attribute)) {
        throw new ModelError('Part attributes must be Attribute instances', 'invalid_attributes');
      }
      return attribute.copy();
    });

    this.isConstrained = false;
    /** @internal @private Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Read full Part data, or reconstruct omitted geometry and collider from a base.
   * Inline geometry, connections and attributes are already placed and are not
   * transformed again. A reconstructed collider keeps the base collider's
   * connections and valid_connections, transformed to the pose, as in GH. The
   * imported dim is kept, not recalculated; it is a finite number or a whole decimal
   * number string. Unknown keys, including an AdvancedPart class_type and its
   * AdvancedPart-only keys, are kept.
   * Compatibility limitation: AdvancedPart records load as Part; additional
   * colliders, supports, constraints and sub-parts are not evaluated.
   * GH-Wasp difference: missing attributes are recovered from the base with placement.
   * @param {import('../types/index.js').PartData} data
   * @param {Part|null} [basePart=null] Required when geometry or collider is omitted
   * @returns {Part}
   * @throws {ModelError} class_type is not Part or AdvancedPart, a field is malformed,
   *   or geometry or collider is omitted without a base that provides it.
   *   Connection indices (active_connections, conn_on_parent, conn_to_parent) must be
   *   nonnegative integers or integer strings; Part IDs keep the int-or-original rule
   */
  static fromData(data, basePart = null) {
    const fields = readPartFields(data, basePart);
    // Only omitted data needs the base inverse; inline data is already placed.
    let baseToPart = null;
    const fromBase = () =>
      (baseToPart ??= relativeTransform(fields.transformation, basePart.transformation));
    const part = new Part(
      fields.known.name,
      fields.geometry ?? transformMesh(basePart.geo, fromBase()),
      fields.connections,
      // As GH Part.from_data: collider connections and valid_connections move with it.
      fields.collider ?? basePart.collider.transform(fromBase(), true, true),
      fields.attributes ?? basePart.attributes.map((attribute) => attribute.transform(fromBase())),
      fields.dim,
      fields.id,
      fields.known.field
    );
    part.transformation = fields.transformation;
    part.parent = fields.parent;
    part.connOnParent = fields.connOnParent;
    part.connToParent = fields.connToParent;
    if (fields.activeConnections) part.activeConnections = fields.activeConnections;
    part.children = fields.children;
    part._extraData = fields.extra;
    return part;
  }

  /**
   * Serialize placed model geometry and independent attribute records.
   * Local mesh placement is baked into vertices; scene-parent transforms are excluded.
   * Kept unknown record keys, such as an AdvancedPart class_type, are written first.
   * @param {boolean} [includeGeo=true] Include display geometry and primary collider
   * @param {boolean} [includeAttributes=true]
   * @returns {import('../types/index.js').PartData}
   */
  toData(includeGeo = true, includeAttributes = true) {
    const data = {
      class_type: 'Part',
      ...copyExtra(this._extraData),
      name: this.name,
      id: this.id,
      field: this.field,
      connections: this.connections.map((connection) => connection.toData()),
      active_connections: [...this.activeConnections],
      transform: transformToData(this.transformation),
      dim: this.dim,
      parent: this.parent,
      conn_on_parent: this.connOnParent,
      conn_to_parent: this.connToParent,
      children: [...this.children],
    };
    if (includeAttributes) data.attributes = this.attributes.map((attribute) => attribute.toData());
    if (includeGeo) {
      data.geometry = meshToData(this.geo);
      data.collider = this.collider.toData();
    }
    return data;
  }

  /**
   * Rebuild rule tables and reopen every connection in place.
   * This resets occupancy; aggregation import restores its occupied slots separately.
   * Rule tables equal Connection.generateRulesTable per connection: live Rules keep
   * their identity, order and duplicates, and Rule.active stays metadata. A rules
   * array is indexed for this call, so edits to its Rules are always observed; pass
   * a RuleIndex (such as Aggregation.ruleIndex) to skip that scan for large rule sets.
   * A Connection with its own generateRulesTable receives `rules` unchanged.
   * @param {import('./rule.js').Rule[]|RuleIndex} rules
   * @returns {void}
   */
  resetPart(rules) {
    const index = rules instanceof RuleIndex ? rules : new RuleIndex(rules);
    this.activeConnections = [];
    for (const [connectionIndex, connection] of this.connections.entries()) {
      if (connection.generateRulesTable === Connection.prototype.generateRulesTable)
        connection.generateRulesTable(index);
      else connection.generateRulesTable(rules);
      this.activeConnections.push(connectionIndex);
    }
  }

  /**
   * Return a transformed copy without changing the source Part or input matrix.
   * Geometry already contains the previous placement. With column vectors,
   * the stored placement is new transform * previous placement, as in GH-Wasp.
   * Kept unknown record keys are copied; a kept add_collider moves with the Part.
   * @param {THREE.Matrix4} matrix Transform to apply after the current placement
   * @param {boolean} [_transformSubParts=false] GH AdvancedPart flag; ignored
   * @param {boolean} [maintainParenting=false] Keep hierarchy references
   * @returns {Part}
   */
  transform(matrix, _transformSubParts = false, maintainParenting = false) {
    const part = new Part(
      this.name,
      transformMesh(this.geo, matrix),
      this.connections.map((connection) => connection.transform(matrix)),
      this.collider.transform(matrix),
      this.attributes.map((attribute) => attribute.transform(matrix)),
      this.dim,
      this.id,
      this.field
    );
    part.transformation.copy(matrix).multiply(this.transformation);
    part._extraData = copyExtra(this._extraData);
    // A kept AdvancedPart additional collider is placed geometry, as in GH AdvancedPart.transform.
    if (this._extraData.add_collider) {
      part._extraData.add_collider = Collider.fromData(this._extraData.add_collider)
        .transform(matrix, true, true)
        .toData();
    }
    if (maintainParenting) copyParenting(this, part);
    return part;
  }

  /**
   * Return a copy with independent mesh buffers, matching GH Mesh.Duplicate.
   * Materials stay shared; attributes, connection frames and kept record keys are copied.
   * @param {boolean} [maintainParenting=false] Keep hierarchy references
   * @returns {Part}
   */
  copy(maintainParenting = false) {
    const part = new Part(
      this.name,
      copyMesh(this.geo),
      this.connections.map((connection) => connection.copy()),
      this.collider.copy(),
      this.attributes,
      this.dim,
      this.id,
      this.field
    );
    part.transformation.copy(this.transformation);
    part._extraData = copyExtra(this._extraData);
    if (maintainParenting) copyParenting(this, part);
    return part;
  }

  /**
   * Return a transformed center without changing this Part.
   * @param {THREE.Matrix4} matrix
   * @returns {THREE.Vector3}
   */
  transformCenter(matrix) {
    return this.center.clone().applyMatrix4(matrix);
  }

  /**
   * Return an independent transformed primary collider; requires a Collider.
   * @param {THREE.Matrix4} matrix
   * @returns {Collider}
   */
  transformCollider(matrix) {
    return this.collider.transform(matrix);
  }
}

/**
 * Check a Part record with the guards of Part.fromData, without creating meshes or
 * a Part. Independent fields are checked separately, so one record can report
 * several errors. Base reconstruction (the inverse of the base pose) is not checked.
 * @internal
 * @param {import('../types/index.js').PartData} data
 * @param {boolean} hasBase Whether a base Part provides omitted geometry and collider
 * @param {(error: ModelError) => void} report Receives each field error
 * @returns {PlacedFields|null} Placement fields as Part.fromData sets them, or null
 *   when the record has an error
 */
export function checkPartData(data, hasBase, report) {
  let isValid = true;
  const fields = readPartFields(data, hasBase, (error) => {
    isValid = false;
    report(error);
  });
  if (!isValid) return null;
  return {
    name: fields.known.name,
    id: fields.id,
    parent: fields.parent,
    connOnParent: fields.connOnParent,
    connToParent: fields.connToParent,
    children: fields.children,
    activeConnections: fields.activeConnections ?? fields.connections.map((_, index) => index),
    connections: fields.connections,
  };
}

/**
 * Read and check every Part record field. Omitted geometry, collider and attributes
 * that the base provides are returned as null. Without report, the first error is
 * thrown. With report, inline meshes and colliders are only checked, `base` says
 * whether a base exists, and each independent field error is reported instead.
 * @param {unknown} data
 * @param {Part|boolean|null} base
 * @param {((error: ModelError) => void)|null} [report=null]
 * @throws {ModelError} Without report, any field error; with it, a non-record
 */
function readPartFields(data, base, report = null) {
  const checkOnly = report !== null;
  const field = (read) => {
    if (!checkOnly) return read();
    try {
      return read();
    } catch (error) {
      if (!(error instanceof ModelError)) throw error;
      report(error);
      return undefined;
    }
  };
  const { known, extra } = splitRecord(data, KNOWN_KEYS, 'Part');
  field(() => {
    if (!PART_CLASSES.includes(extra.class_type))
      throw new ModelError(
        `Unsupported part class: ${extra.class_type}`,
        'unsupported_part',
        'class_type'
      );
  });
  field(() => {
    if (typeof known.name !== 'string' || !known.name.length)
      throw new ModelError('Expected a nonempty string name', 'invalid_name', 'name');
  });
  const transformation = field(() =>
    known.transform
      ? readNested('transform', () => transformFromData(known.transform))
      : new THREE.Matrix4()
  );
  const requireBase = (name, isProvided) => {
    if (!isProvided) {
      throw new ModelError(
        `A Part record without ${name} requires a base Part that provides it`,
        'missing_base',
        name
      );
    }
    return null;
  };
  const geometry = field(() =>
    Object.hasOwn(known, 'geometry')
      ? readNested('geometry', () =>
          (checkOnly ? meshArraysFromData : meshFromData)(known.geometry)
        )
      : requireBase('geometry', checkOnly ? base : base?.geo != null)
  );
  const collider = field(() =>
    known.collider != null
      ? readNested('collider', () =>
          (checkOnly ? checkColliderData : Collider.fromData)(known.collider)
        )
      : requireBase('collider', checkOnly ? base : base?.collider != null)
  );
  const connections = field(() => {
    if (!Array.isArray(known.connections))
      throw new ModelError('Expected a connections array', 'invalid_connections', 'connections');
    return known.connections.map((connection, i) =>
      field(() => readNested(`connections[${i}]`, () => Connection.fromData(connection)))
    );
  });
  const attributes = field(() =>
    known.attributes == null && base
      ? null
      : readList(known, 'attributes', 'invalid_attributes').map((attribute, i) =>
          field(() => readNested(`attributes[${i}]`, () => Attribute.fromData(attribute)))
        )
  );
  const dim = field(() =>
    numberFromData(known.dim, 'dim', 'invalid_extent', 'Expected a finite serialized dimension')
  );
  const activeConnections = field(() => {
    if (known.active_connections == null) return null;
    if (!Array.isArray(known.active_connections))
      throw new ModelError(
        'Expected an active_connections array',
        'invalid_connections',
        'active_connections'
      );
    return known.active_connections.map((value, i) =>
      field(() => connectionIndexFromData(value, `active_connections[${i}]`))
    );
  });
  return {
    known,
    extra,
    transformation,
    geometry: checkOnly ? null : geometry,
    collider: checkOnly ? null : collider,
    connections,
    attributes,
    dim,
    id: idFromData(known.id),
    parent: idFromData(known.parent),
    connOnParent: field(() => connectionIndexFromData(known.conn_on_parent, 'conn_on_parent')),
    connToParent: field(() => connectionIndexFromData(known.conn_to_parent, 'conn_to_parent')),
    activeConnections,
    children: field(() => readList(known, 'children', 'invalid_collection').map(idFromData)),
  };
}

/**
 * Placement fields of a Part record, as read by checkPartData.
 * @typedef {{name: string, id: unknown, parent: unknown, connOnParent: number|null,
 *   connToParent: number|null, children: unknown[], activeConnections: number[],
 *   connections: Connection[]}} PlacedFields
 */

// A connection index: null when missing, otherwise a nonnegative integer or integer string.
function connectionIndexFromData(value, path) {
  if (value == null) return null;
  const index = integerFromData(value, path);
  if (index < 0)
    throw new ModelError(`Expected a nonnegative ${path}`, 'invalid_connection_id', path);
  return index;
}

// Optional list fields: missing or null reads as empty.
function readList(known, key, code) {
  const value = known[key] ?? [];
  if (!Array.isArray(value)) throw new ModelError(`Expected a ${key} array`, code, key);
  return value;
}

function copyParenting(source, target) {
  target.parent = source.parent;
  target.connOnParent = source.connOnParent;
  target.connToParent = source.connToParent;
  target.children = [...source.children];
}

// GH Part.__init__: surface centroid and largest distance to primary collider vertices.
function computeCenterAndDim(mesh, collider, automatic) {
  const defaultResult = { center: new THREE.Vector3(), dim: 1 };
  if (!mesh || !mesh.geometry) return defaultResult;

  const center = meshAreaCentroid(mesh);
  if (!automatic) return { center, dim: null };
  let radius = null;
  const vertex = new THREE.Vector3();
  for (const body of collider?.geometry ?? []) {
    const position = body.geometry.getAttribute('position');
    if (!position) continue;
    const matrix = localMatrix(body);
    // All vertices count, including unreferenced ones on directly built meshes.
    for (let i = 0; i < position.count; i++) {
      const distance = center.distanceTo(
        vertex.fromBufferAttribute(position, i).applyMatrix4(matrix)
      );
      if (!Number.isFinite(distance))
        throw new ModelError('Cannot compute dim from nonfinite collider vertices');
      radius = Math.max(radius ?? 0, distance);
    }
  }
  if (radius !== null) return { center, dim: radius };

  // GH-Wasp difference: no primary vertices gives GH None. Use a finite display
  // radius for empty or missing colliders instead, without mutating bounds.
  const position = mesh.geometry.getAttribute('position');
  if (!position?.count) return { center, dim: defaultResult.dim };
  const sphereCenter = new THREE.Box3()
    .setFromBufferAttribute(position)
    .getCenter(new THREE.Vector3());
  let radiusSq = 0;
  for (let i = 0; i < position.count; i++) {
    radiusSq = Math.max(
      radiusSq,
      vertex.fromBufferAttribute(position, i).distanceToSquared(sphereCenter)
    );
  }
  const fallback =
    Math.sqrt(radiusSq) *
    Math.max(Math.abs(mesh.scale.x), Math.abs(mesh.scale.y), Math.abs(mesh.scale.z));
  if (!Number.isFinite(fallback))
    throw new ModelError('Cannot compute dim from nonfinite display vertices');
  return { center, dim: fallback };
}
