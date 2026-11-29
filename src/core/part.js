/**
 * WaspJS — Part geometry and placed instances.
 * Upstream module: src/wasp/core/parts.py
 */
import { ModelError } from '../contracts/results.js';

import { copyMesh, meshAreaCentroid } from './geometry/meshes.js';
import { meshFromData, meshToData } from './transport/meshData.js';
import { transformFromData, transformToData } from './transport/matrixData.js';
import { idFromData } from './transport/aggregationData.js';
import { relativeTransform } from './geometry/transforms.js';
import { Connection } from './connection.js';
import { Collider } from './collider.js';
import * as THREE from 'three';
import { copyAttributes, transformAttributes } from './attributes.js';
import { resetIndexedRules } from './ruleIndex.js';

// class_type stays with the kept keys, so an AdvancedPart discriminator is written back.
const partKeys = new Set([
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

// ==================== Part ====================
/**
 * Represents a single placeable part with geometry, connections, and collider.
 */
export class Part {
  /**
   * Assign owners and sequential IDs to the supplied Connection objects,
   * retaining their references as GH Part.__init__ does.
   * @param {string} name
   * @param {THREE.Mesh} geometry
   * @param {Connection[]} connections
   * @param {Collider|null} [collider=null] Supply a Collider for copy/transform/placement
   * @param {Array<unknown>} [attributes] JSON values associated with the part
   * @param {number|null} [dim=null] Explicit size or automatic primary-collider radius
   * @param {number|string|null} [id=null]
   * @param {unknown} [field=null] Field-channel metadata, written back unchanged
   */
  constructor(
    name,
    geometry,
    connections,
    collider = null,
    attributes,
    dim = null,
    id = null,
    field = null
  ) {
    this.name = name;
    this.id = id;
    this.geo = geometry;
    this.field = field;

    this.connections = [];
    this.activeConnections = [];

    let count = 0;
    for (let conn of connections) {
      conn.part = this.name;
      conn.id = count;
      this.activeConnections.push(count);
      this.connections.push(conn);
      count++;
    }

    this.transformation = new THREE.Matrix4().identity();

    const { center, dim: computedDim } = computeCenterAndDim(geometry, collider, dim === null);
    this.center = center;
    this.collider = collider;
    this.dim = dim !== null ? dim : computedDim;

    this.parent = null;
    this.connOnParent = null;
    this.connToParent = null;
    this.children = [];

    this.attributes = copyAttributes(attributes);

    this.isConstrained = false;
    /** @internal Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Read full Part data or reconstruct omitted geometry using a matching base.
   * Inline geometry, connections and attributes are already placed; do not transform twice.
   * Imported dim is retained, not recalculated. Unknown keys, including an
   * AdvancedPart class_type and its AdvancedPart-only keys, are kept for toData.
   * Compatibility limitation: AdvancedPart records load as Part; additional
   * colliders, supports, constraints and sub-parts are not evaluated.
   * @param {import('../types/index.js').PartData} data
   * @param {Part|null} [basePart=null] Required when geometry is omitted
   * @returns {Part|null} Null when the record has no geometry or base
   */
  static fromData(data, basePart = null) {
    let pName = data['name'];
    let pTransform = data['transform']
      ? transformFromData(data['transform'])
      : new THREE.Matrix4().identity();
    // Only omitted data needs the base inverse; inline data is already placed.
    let baseToPart = null;
    const fromBase = () => (baseToPart ??= relativeTransform(pTransform, basePart.transformation));
    let pGeometry = null;
    if (Object.prototype.hasOwnProperty.call(data, 'geometry')) {
      pGeometry = meshFromData(data['geometry']);
    } else if (basePart !== null) {
      pGeometry = copyMesh(basePart.geo);
      pGeometry.applyMatrix4(fromBase());
    } else {
      return null;
    }
    let pConnections = data['connections'].map((cData) => Connection.fromData(cData));
    let pCollider = null;
    if (Object.prototype.hasOwnProperty.call(data, 'collider') && data['collider']) {
      pCollider = Collider.fromData(data['collider']);
    } else if (basePart !== null && basePart.collider !== null) {
      pCollider = basePart.collider.transform(fromBase());
    } else {
      pCollider = new Collider([], false, false, [], []);
    }
    // Inline instance attributes already contain placement, including Light.
    // GH-Wasp difference: recover missing legacy attributes from the base.
    let pAttributes =
      data['attributes'] ?? (basePart ? transformAttributes(basePart.attributes, fromBase()) : []);
    let pDim = parseFloat(data['dim']);

    let pId = idFromData(data['id']);
    let pField = data['field'];

    let part = new Part(pName, pGeometry, pConnections, pCollider, pAttributes, pDim, pId, pField);
    part.transformation = pTransform;
    part.parent = idFromData(data['parent']);
    part.connOnParent = idFromData(data['conn_on_parent']);
    part.connToParent = idFromData(data['conn_to_parent']);
    if (Array.isArray(data['active_connections'])) {
      part.activeConnections = data['active_connections'].map(idFromData);
    }

    for (let childData of data['children'] || []) {
      part.children.push(idFromData(childData));
    }
    part._extraData = globalThis.structuredClone(
      Object.fromEntries(Object.entries(data).filter(([key]) => !partKeys.has(key)))
    );

    return part;
  }

  /**
   * Serialize placed model geometry and independently copied attribute JSON.
   * Local mesh placement is baked into vertices; scene-parent transforms are excluded.
   * The two flags control geometry and primary collider, not attribute inclusion.
   * Kept unknown record keys, such as an AdvancedPart class_type, are written first.
   * @param {boolean} [includeGeo=true]
   * @param {boolean} [includeCollider=true]
   * @returns {import('../types/index.js').PartData}
   */
  toData(includeGeo = true, includeCollider = true) {
    const data = {
      class_type: 'Part',
      ...globalThis.structuredClone(this._extraData),
      name: this.name,
      id: this.id,
      field: this.field,
      connections: this.connections.map((conn) => conn.toData()),
      active_connections: [...this.activeConnections],
      transform: transformToData(this.transformation),
      dim: this.dim,
      parent: this.parent,
      conn_on_parent: this.connOnParent,
      conn_to_parent: this.connToParent,
      children: [...this.children],
    };

    data['attributes'] = copyAttributes(this.attributes);

    if (includeGeo) {
      data['geometry'] = meshToData(this.geo);
    }
    if (includeCollider) {
      data['collider'] = this.collider.toData();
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
   * @param {THREE.Matrix4} trans Transform to apply after the current placement
   * @param {boolean} [_transformSubParts=false] Reserved for base Part compatibility
   * @param {boolean} [maintainParenting=false] Preserve hierarchy references
   * @returns {Part}
   */
  transform(trans, _transformSubParts = false, maintainParenting = false) {
    let geoTrans = copyMesh(this.geo);
    geoTrans.applyMatrix4(trans);

    let colliderTrans = this.collider.transform(trans);

    let connectionsTrans = [];
    for (let conn of this.connections) {
      let connTrans = conn.transform(trans);
      connectionsTrans.push(connTrans);
    }

    let partTrans = new Part(
      this.name,
      geoTrans,
      connectionsTrans,
      colliderTrans,
      transformAttributes(this.attributes, trans),
      this.dim,
      this.id,
      this.field
    );

    partTrans.transformation.copy(trans).multiply(this.transformation);
    partTrans._extraData = globalThis.structuredClone(this._extraData);
    // A kept AdvancedPart additional collider is placed geometry, as GH AdvancedPart.transform.
    if (this._extraData.add_collider)
      partTrans._extraData.add_collider = Collider.fromData(this._extraData.add_collider)
        .transform(trans, true, true)
        .toData();

    if (maintainParenting) {
      partTrans.parent = this.parent;
      partTrans.connOnParent = this.connOnParent;
      partTrans.connToParent = this.connToParent;
      partTrans.children = [...this.children];
    }
    return partTrans;
  }

  /**
   * Return a copy with independent mesh buffers, matching GH Mesh.Duplicate.
   * Materials remain shared; attributes, connection frames and kept record keys are copied.
   * @param {boolean} [maintainParenting=false] Preserve hierarchy references
   * @returns {Part}
   */
  copy(maintainParenting = false) {
    let geoCopy = copyMesh(this.geo);

    let colliderCopy = this.collider.copy();

    let connectionsCopy = this.connections.map((conn) => conn.copy());

    let partCopy = new Part(
      this.name,
      geoCopy,
      connectionsCopy,
      colliderCopy,
      this.attributes,
      this.dim,
      this.id,
      this.field
    );
    partCopy.transformation.copy(this.transformation);
    partCopy._extraData = globalThis.structuredClone(this._extraData);

    if (maintainParenting) {
      partCopy.parent = this.parent;
      partCopy.connOnParent = this.connOnParent;
      partCopy.connToParent = this.connToParent;
      partCopy.children = [...this.children];
    }

    return partCopy;
  }

  /**
   * Return a transformed center without changing this Part.
   * @param {THREE.Matrix4} trans
   * @returns {THREE.Vector3}
   */
  transformCenter(trans) {
    const centerTrans = this.center.clone();
    centerTrans.applyMatrix4(trans);
    return centerTrans;
  }

  /**
   * Return an independent transformed primary collider; requires a Collider.
   * @param {THREE.Matrix4} trans
   * @returns {Collider}
   */
  transformCollider(trans) {
    return this.collider.transform(trans);
  }
}

// GH Part.__init__: surface centroid and largest distance to primary collider vertices.
function computeCenterAndDim(mesh, collider, automatic) {
  const defaultResult = { center: new THREE.Vector3(), dim: 1 };
  if (!mesh || !mesh.geometry) {
    return defaultResult;
  }

  const center = meshAreaCentroid(mesh);
  if (!automatic) return { center, dim: null };
  let radius = null;
  const vertex = new THREE.Vector3();
  for (const body of collider?.geometry ?? []) {
    const position = body.geometry.getAttribute('position');
    if (!position) continue;
    const transform = body.matrixAutoUpdate
      ? new THREE.Matrix4().compose(body.position, body.quaternion, body.scale)
      : body.matrix;
    // All vertices count, including unreferenced ones on directly built meshes.
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(transform);
      const distance = center.distanceTo(vertex);
      if (!Number.isFinite(distance))
        throw new ModelError('Cannot compute dim from nonfinite collider vertices');
      radius = Math.max(radius ?? 0, distance);
    }
  }
  if (radius !== null) return { center, dim: radius };

  // GH-Wasp difference: no primary vertices gives GH None. Retain a finite JS
  // display-radius fallback for empty/missing colliders, without mutating bounds.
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
