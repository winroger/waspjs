/** WaspJS — Part definitions and placed instances. GH counterpart: core/parts.py. */
import * as THREE from 'three';

import { ModelError } from '../contracts/results.js';
import { Attribute } from './attributes.js';
import { Collider } from './collider.js';
import { Connection } from './connection.js';
import { copyMesh, localMatrix, meshAreaCentroid, transformMesh } from './geometry/meshes.js';
import { relativeTransform } from './geometry/transforms.js';
import { resetIndexedRules } from './ruleIndex.js';
import { idFromData } from './transport/aggregationData.js';
import { transformFromData, transformToData } from './transport/matrixData.js';
import { meshFromData, meshToData } from './transport/meshData.js';
import { readNested, splitRecord } from './transport/records.js';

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

    this.parent = null;
    this.connOnParent = null;
    this.connToParent = null;
    this.children = [];

    this.attributes = attributes.map((attribute) => {
      if (!(attribute instanceof Attribute)) {
        throw new ModelError('Part attributes must be Attribute instances', 'invalid_attributes');
      }
      return attribute.copy();
    });

    this.isConstrained = false;
    /** @internal Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Read full Part data, or reconstruct omitted geometry and collider from a base.
   * Inline geometry, connections and attributes are already placed and are not
   * transformed again. The imported dim is kept, not recalculated. Unknown keys,
   * including an AdvancedPart class_type and its AdvancedPart-only keys, are kept.
   * Compatibility limitation: AdvancedPart records load as Part; additional
   * colliders, supports, constraints and sub-parts are not evaluated.
   * GH-Wasp difference: missing attributes are recovered from the base with placement.
   * @param {import('../types/index.js').PartData} data
   * @param {Part|null} [basePart=null] Required when geometry or collider is omitted
   * @returns {Part}
   * @throws {ModelError} class_type is not Part or AdvancedPart, a field is malformed,
   *   or geometry or collider is omitted without a base that provides it
   */
  static fromData(data, basePart = null) {
    const { known, extra } = splitRecord(data, KNOWN_KEYS, 'Part');
    if (!PART_CLASSES.includes(extra.class_type))
      throw new ModelError(
        `Unsupported part class: ${extra.class_type}`,
        'unsupported_part',
        'class_type'
      );
    const transformation = known.transform
      ? readNested('transform', () => transformFromData(known.transform))
      : new THREE.Matrix4();
    // Only omitted data needs the base inverse; inline data is already placed.
    let baseToPart = null;
    const fromBase = () =>
      (baseToPart ??= relativeTransform(transformation, basePart.transformation));
    const requireBase = (field, value) => {
      if (value == null) {
        throw new ModelError(
          `A Part record without ${field} requires a base Part that provides it`,
          'missing_base',
          field
        );
      }
      return value;
    };

    const geometry = Object.hasOwn(known, 'geometry')
      ? readNested('geometry', () => meshFromData(known.geometry))
      : transformMesh(requireBase('geometry', basePart?.geo), fromBase());
    const collider =
      known.collider != null
        ? readNested('collider', () => Collider.fromData(known.collider))
        : requireBase('collider', basePart?.collider).transform(fromBase());
    if (!Array.isArray(known.connections)) {
      throw new ModelError('Expected a connections array', 'invalid_connections', 'connections');
    }
    const connections = known.connections.map((connection, i) =>
      readNested(`connections[${i}]`, () => Connection.fromData(connection))
    );
    const attributes =
      known.attributes == null && basePart !== null
        ? basePart.attributes.map((attribute) => attribute.transform(fromBase()))
        : readList(known, 'attributes', 'invalid_attributes').map((attribute, i) =>
            readNested(`attributes[${i}]`, () => Attribute.fromData(attribute))
          );

    const part = new Part(
      known.name,
      geometry,
      connections,
      collider,
      attributes,
      parseFloat(known.dim),
      idFromData(known.id),
      known.field
    );
    part.transformation = transformation;
    part.parent = idFromData(known.parent);
    part.connOnParent = idFromData(known.conn_on_parent);
    part.connToParent = idFromData(known.conn_to_parent);
    if (Array.isArray(known.active_connections)) {
      part.activeConnections = known.active_connections.map(idFromData);
    }
    part.children = readList(known, 'children', 'invalid_collection').map(idFromData);
    part._extraData = extra;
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
      ...globalThis.structuredClone(this._extraData),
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
   * @param {import('./rule.js').Rule[]} rules
   * @returns {void}
   */
  resetPart(rules) {
    resetIndexedRules(this, rules);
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
    part._extraData = globalThis.structuredClone(this._extraData);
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
    part._extraData = globalThis.structuredClone(this._extraData);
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
