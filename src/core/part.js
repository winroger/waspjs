/**
 * WaspJS — Part geometry, placed instances and AdvancedPart support.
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
   * @param {unknown} [field=null] Field-channel metadata, interpreted by Aggregation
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
  }

  /**
   * Read full Part data or reconstruct omitted geometry using a matching base.
   * Inline geometry, connections and attributes are already placed; do not transform twice.
   * Dispatches AdvancedPart data to its reader. Imported dim is retained, not recalculated.
   * @param {import('../types/index.js').PartData|import('../types/index.js').AdvancedPartData} data
   * @param {Part|null} [basePart=null] Required when geometry is omitted
   * @returns {Part|AdvancedPart|null} Null when a plain Part has no geometry or base
   */
  static fromData(data, basePart = null) {
    if (data.class_type === 'AdvancedPart') return AdvancedPart.fromData(data, basePart);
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

    return part;
  }

  /**
   * Serialize placed model geometry and independently copied attribute JSON.
   * Local mesh placement is baked into vertices; scene-parent transforms are excluded.
   * The two flags control geometry and primary collider, not attribute inclusion.
   * @param {boolean} [includeGeo=true]
   * @param {boolean} [includeCollider=true]
   * @returns {import('../types/index.js').PartData}
   */
  toData(includeGeo = true, includeCollider = true) {
    const data = {
      class_type: 'Part',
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
    let count = 0;
    this.activeConnections = [];
    for (let conn of this.connections) {
      conn.generateRulesTable(rules);
      this.activeConnections.push(count);
      count++;
    }
  }

  /**
   * Return a transformed copy without changing the source Part or input matrix.
   * Geometry already contains the previous placement. With column vectors,
   * the stored placement is new transform * previous placement, as in GH-Wasp.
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
   * Materials remain shared; attributes and connection frames are copied.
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

// ==================== AdvancedPart ====================

/**
 * Part with additional fabrication/free-space colliders, in model coordinates.
 * Compatibility limitation: supports, adjacency/orientation constraints and
 * sub-parts are rejected until their separately tested counterparts exist.
 */
export class AdvancedPart extends Part {
  /**
   * Positional order follows GH AdvancedPart; the inherited JS dim calculation
   * remains in use when dim=null. Connections follow the Part ownership contract.
   * @param {string} name
   * @param {THREE.Mesh} geometry
   * @param {Connection[]} connections
   * @param {Collider} collider
   * @param {Array<unknown>} [attributes=[]]
   * @param {Collider|null} [additionalCollider=null]
   * @param {unknown[]} [supports=[]] Empty only.
   * @param {number|null} [dim=null]
   * @param {number|string|null} [id=null]
   * @param {unknown} [field=null]
   * @param {unknown[]} [subParts=[]] Empty only.
   * @param {unknown[]} [adjacencyConstraints=[]] Empty only.
   * @param {unknown[]} [orientationConstraints=[]] Empty only.
   */
  constructor(
    name,
    geometry,
    connections,
    collider,
    attributes = [],
    additionalCollider = null,
    supports = [],
    dim = null,
    id = null,
    field = null,
    subParts = [],
    adjacencyConstraints = [],
    orientationConstraints = []
  ) {
    assertAdvancedCollections({ supports, subParts, adjacencyConstraints, orientationConstraints });
    if (!(collider instanceof Collider))
      throw new ModelError('AdvancedPart requires a primary Collider');
    if (additionalCollider !== null && !(additionalCollider instanceof Collider)) {
      throw new ModelError('AdvancedPart add_collider must be a Collider or null');
    }
    super(name, geometry, connections, collider, attributes, dim, id, field);
    this.additionalCollider = additionalCollider;
    this.supports = supports;
    this.adjacencyConstraints = adjacencyConstraints;
    this.orientationConstraints = orientationConstraints;
    this.subParts = subParts;
    this.hierarchyLevel = 0;
    this.isConstrained = additionalCollider !== null;
    this._extraData = {};
  }

  /** Validate the implemented subset, including mutable runtime lists. @internal */
  _assertSupported() {
    assertAdvancedCollections(this);
    if (this.additionalCollider !== null && !(this.additionalCollider instanceof Collider)) {
      throw new ModelError('AdvancedPart add_collider must be a Collider or null');
    }
  }

  /**
   * Read inline placed data or recover omitted primary geometry from a base.
   * Explicit additional collider data is already placed and is never moved again.
   * @param {import('../types/index.js').AdvancedPartData} data
   * @param {AdvancedPart|null} [basePart=null]
   * @returns {AdvancedPart|null}
   */
  static fromData(data, basePart = null) {
    assertAdvancedCollections({
      supports: data.supports,
      subParts: data.sub_parts,
      adjacencyConstraints: data.adjacency_const,
      orientationConstraints: data.orientation_const,
      hierarchyLevel: data.hierarchy_level,
    });
    if (basePart instanceof AdvancedPart) basePart._assertSupported();
    if (data.class_type !== 'AdvancedPart')
      throw new ModelError('Expected AdvancedPart class_type');
    if (!Object.hasOwn(data, 'geometry') && !(basePart instanceof AdvancedPart)) {
      throw new ModelError('AdvancedPart light import requires an AdvancedPart base');
    }
    if (!data.collider && !basePart)
      throw new ModelError('AdvancedPart import requires primary collider data or a base');
    const part = Part.fromData({ ...data, class_type: 'Part' }, basePart);
    if (!part) return null;
    // GH-Wasp difference: like primary geometry, omitted legacy additional
    // geometry can be recovered once from a base. Explicit null clears it.
    const additional = Object.hasOwn(data, 'add_collider')
      ? data.add_collider === null
        ? null
        : Collider.fromData(data.add_collider)
      : basePart?.additionalCollider
        ? basePart.additionalCollider.transform(
            relativeTransform(part.transformation, basePart.transformation),
            true,
            true
          )
        : null;
    const result = advancedFromPart(part, additional);
    const known = new Set([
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
      'add_collider',
      'supports',
      'sub_parts',
      'adjacency_const',
      'orientation_const',
      'hierarchy_level',
    ]);
    result._extraData = globalThis.structuredClone(
      Object.fromEntries(Object.entries(data).filter(([key]) => !known.has(key)))
    );
    return result;
  }

  /**
   * Export the GH discriminator and additional collider even in JS Light data.
   * The two flags retain Part.toData's JS meanings: geometry and primary collider.
   * @param {boolean} [includeGeo=true]
   * @param {boolean} [includeCollider=true]
   * @returns {import('../types/index.js').AdvancedPartData}
   */
  toData(includeGeo = true, includeCollider = true) {
    this._assertSupported();
    return {
      ...globalThis.structuredClone(this._extraData),
      ...super.toData(includeGeo, includeCollider),
      class_type: 'AdvancedPart',
      add_collider: this.additionalCollider?.toData() ?? null,
      adjacency_const: [],
      sub_parts: [],
    };
  }

  /**
   * Move independent Part buffers and additional meshes/connections once.
   * GH parameter order includes sub_level before maintain_parenting.
   * @param {THREE.Matrix4} trans
   * @param {boolean} [transformSubParts=false] Hierarchy is not implemented.
   * @param {number} [subLevel=0] Hierarchy is not implemented.
   * @param {boolean} [maintainParenting=false]
   * @returns {AdvancedPart}
   */
  transform(trans, transformSubParts = false, subLevel = 0, maintainParenting = false) {
    this._assertSupported();
    if (transformSubParts || subLevel !== 0)
      throw new ModelError('AdvancedPart sub-part transforms are not implemented');
    const result = advancedFromPart(
      super.transform(trans, false, maintainParenting),
      this.additionalCollider?.transform(trans, true, true) ?? null
    );
    result.isConstrained = true; // GH marks even an otherwise empty transformed AdvancedPart.
    result._extraData = globalThis.structuredClone(this._extraData);
    return result;
  }

  /**
   * Copy all Part and additional collider buffers independently.
   * @param {boolean} [maintainParenting=false]
   * @returns {AdvancedPart}
   */
  copy(maintainParenting = false) {
    this._assertSupported();
    const result = advancedFromPart(
      super.copy(maintainParenting),
      this.additionalCollider?.copy() ?? null
    );
    result.isConstrained = true;
    result._extraData = globalThis.structuredClone(this._extraData);
    return result;
  }
}

/** JS-specific guard against silently ineffective, not-yet-ported constraints. @internal */
function assertAdvancedCollections(value) {
  for (const key of ['supports', 'subParts', 'adjacencyConstraints', 'orientationConstraints']) {
    if (value[key] !== undefined && (!Array.isArray(value[key]) || value[key].length)) {
      throw new ModelError(
        `AdvancedPart ${key} is not implemented; only an empty array is supported`
      );
    }
  }
  if (value.hierarchyLevel != null && value.hierarchyLevel !== 0) {
    throw new ModelError('AdvancedPart hierarchy is not implemented');
  }
}

/** Reuse Part reconstruction/copy/transform without duplicating its geometry logic. @internal */
function advancedFromPart(part, additional) {
  const result = new AdvancedPart(
    part.name,
    part.geo,
    part.connections,
    part.collider,
    part.attributes,
    additional,
    [],
    part.dim,
    part.id,
    part.field
  );
  result.transformation.copy(part.transformation);
  result.parent = part.parent;
  result.connOnParent = part.connOnParent;
  result.connToParent = part.connToParent;
  result.children = [...part.children];
  result.activeConnections = [...part.activeConnections];
  return result;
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
