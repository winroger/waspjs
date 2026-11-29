/** WaspJS — Collider meshes and surface collision checks. GH counterpart: core/colliders.py. */
import { ModelError } from '../contracts/results.js';
import { Connection } from './connection.js';
import { checkMeshesIntersection, checkMeshLineIntersection } from './geometry/collision.js';
import { copyMesh, transformMesh } from './geometry/meshes.js';
import { meshArraysFromData, meshFromData, meshToData } from './transport/meshData.js';
import { integerFromData, readNested, splitRecord } from './transport/records.js';

/** Wire keys read by Collider.fromData; other keys are kept in `_extraData`. @internal */
export const KNOWN_KEYS = new Set([
  'geometry',
  'multiple',
  'check_all',
  'connections',
  'valid_connections',
]);

/** Stores composite collision meshes or alternative free-space variants. */
export class Collider {
  /**
   * Keep the supplied meshes and Connections; copy the valid index list.
   * @param {Array<import('three').Mesh>} geometry
   * @param {boolean} [multiple=false] Alternative variants rather than one composite obstacle
   * @param {boolean} [checkAll=false] Enumerate every free variant instead of stopping at the first
   * @param {Connection[]} [connections=[]] One per variant when multiple
   * @param {number[]} [validConnections=[]] Free variant indices, not Connection.id values
   */
  constructor(
    geometry,
    multiple = false,
    checkAll = false,
    connections = [],
    validConnections = []
  ) {
    this.geometry = geometry;
    this.multiple = multiple;
    this.checkAll = checkAll;
    this.connections = connections;
    // JSON quads are already triangles in the BufferGeometry representation.
    this.facesCount = geometry.reduce((count, mesh) => {
      const source = mesh.geometry;
      const vertexCount = source.index?.count ?? source.getAttribute('position')?.count ?? 0;
      return count + Math.floor(vertexCount / 3);
    }, 0);
    this.validConnections = [...validConnections];
    this.setConnections = Boolean(this.multiple) && connections.length === geometry.length;
    /** @internal Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Reconstruct collider meshes and connections from model-coordinate JSON.
   * @param {import('../types/index.js').ColliderData} data
   * @returns {Collider}
   * @throws {ModelError} A list, flag, mesh, connection or index is malformed
   */
  static fromData(data) {
    const fields = readColliderFields(data, meshFromData);
    const collider = new Collider(
      fields.geometry,
      fields.multiple,
      fields.checkAll,
      fields.connections,
      fields.validConnections
    );
    collider._extraData = fields.extra;
    return collider;
  }

  /**
   * Serialize model-space meshes and connections as an independent snapshot.
   * @returns {import('../types/index.js').ColliderData}
   */
  toData() {
    return {
      ...globalThis.structuredClone(this._extraData),
      geometry: this.geometry.map(meshToData),
      multiple: this.multiple,
      check_all: this.checkAll,
      connections: this.connections.map((connection) => connection.toData()),
      valid_connections: [...this.validConnections],
    };
  }

  /**
   * Transform independent mesh copies, matching GH Collider.transform.
   * @param {import('three').Matrix4} matrix
   * @param {boolean} [transformConnections=false] Otherwise the result has no connections
   * @param {boolean} [maintainValid=false] Otherwise validConnections starts empty
   * @returns {Collider}
   */
  transform(matrix, transformConnections = false, maintainValid = false) {
    const collider = new Collider(
      this.geometry.map((mesh) => transformMesh(mesh, matrix)),
      this.multiple,
      this.checkAll,
      transformConnections
        ? this.connections.map((connection) => connection.transform(matrix))
        : [],
      maintainValid ? this.validConnections : []
    );
    collider._extraData = globalThis.structuredClone(this._extraData);
    return collider;
  }

  /**
   * Copy collider meshes with independent buffers, matching GH Mesh.Duplicate.
   * @returns {Collider}
   */
  copy() {
    const collider = new Collider(
      this.geometry.map(copyMesh),
      this.multiple,
      this.checkAll,
      this.connections.map((connection) => connection.copy()),
      this.validConnections
    );
    collider._extraData = globalThis.structuredClone(this._extraData);
    return collider;
  }

  /**
   * Test all meshes; multiple=true accepts any free variant and records its
   * geometry index in validConnections when connections are associated.
   * checkAll controls enumeration, not an AND of variants.
   * @param {Array<{collider: Collider}>} parts
   * @returns {boolean} True when blocked
   */
  checkCollisionsWithParts(parts) {
    return isBlocked(this, parts, true);
  }

  /**
   * Test selected array indices without changing validConnections, as GH does.
   * @param {Array<{collider: Collider}>} parts
   * @param {number[]} ids Array indices, not Part.id values
   * @returns {boolean} True when blocked
   */
  checkCollisionsById(parts, ids) {
    return isBlocked(
      this,
      ids.map((id) => parts[id]),
      false
    );
  }

  /**
   * Test a finite model-space segment against every collider mesh, as GH MeshLine.
   * Endpoint contacts count; coplanar and zero-length segments do not.
   * Empty collider lists return false.
   * @param {import('three').Line3|import('../types/index.js').SegmentData} line
   * @returns {boolean}
   * @throws {ModelError} The segment endpoints are missing or non-finite
   */
  checkIntersectionWithLine(line) {
    return this.geometry.some((mesh) => checkMeshLineIntersection(mesh, line));
  }
}

/**
 * Check a Collider record with the guards of Collider.fromData, without creating meshes.
 * @internal
 * @param {import('../types/index.js').ColliderData} data
 * @returns {void}
 * @throws {ModelError} A list, flag, mesh, connection or index is malformed
 */
export function checkColliderData(data) {
  readColliderFields(data, meshArraysFromData);
}

/** Read and check every Collider record field; meshes are read with readMesh. */
function readColliderFields(data, readMesh) {
  const { known, extra } = splitRecord(data, KNOWN_KEYS, 'Collider');
  for (const key of ['geometry', 'connections', 'valid_connections']) {
    if (!Array.isArray(known[key])) {
      throw new ModelError(`Expected a ${key} array`, 'invalid_collider', key);
    }
  }
  for (const key of ['multiple', 'check_all']) {
    if (known[key] !== undefined && typeof known[key] !== 'boolean') {
      throw new ModelError('Expected a boolean', 'invalid_flag', key);
    }
  }
  return {
    geometry: known.geometry.map((mesh, i) => readNested(`geometry[${i}]`, () => readMesh(mesh))),
    multiple: known.multiple,
    checkAll: known.check_all,
    connections: known.connections.map((connection, i) =>
      readNested(`connections[${i}]`, () => Connection.fromData(connection))
    ),
    validConnections: known.valid_connections.map((index, i) =>
      integerFromData(index, `valid_connections[${i}]`)
    ),
    extra,
  };
}

/**
 * Shared GH check_collisions_w_parts/check_collisions_by_id loop. A simple collider
 * is blocked by any intersection; a multiple collider is blocked only when no
 * variant is free. With recordValid, free variant indices replace validConnections.
 */
function isBlocked(collider, obstacles, recordValid) {
  const intersects = (mesh) =>
    obstacles.some((part) =>
      part.collider.geometry.some((other) => checkMeshesIntersection(mesh, other))
    );
  if (!collider.multiple) return collider.geometry.some(intersects);
  if (recordValid) collider.validConnections = [];
  let hasFreeVariant = false;
  for (const [index, mesh] of collider.geometry.entries()) {
    if (intersects(mesh)) continue;
    hasFreeVariant = true;
    if (recordValid && collider.setConnections) collider.validConnections.push(index);
    if (!collider.checkAll) break;
  }
  return !hasFreeVariant;
}
