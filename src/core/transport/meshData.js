/** WaspJS — mesh JSON conversion. GH counterpart: utilities.py mesh_to_data/mesh_from_data. */
import * as THREE from 'three';

import { ModelError } from '../../contracts/results.js';
import { localMatrix } from '../geometry/meshes.js';
import { isRecord } from './records.js';

/**
 * Convert a mesh to plain vertex/face data with its local placement baked in.
 * Scene-parent transforms are presentation state, not part of the Wasp data.
 * JS adaptation: Rhino stores mesh vertices in placed coordinates, so the Three.js
 * local placement is baked in; indexed and non-indexed BufferGeometry are supported.
 * Baked coordinates are rounded to Float32, the precision meshFromData stores, so
 * written vertices read back exactly and a save after a load is byte-identical.
 * The mesh and its shared geometry are not updated or mutated.
 * @param {THREE.Mesh} mesh
 * @returns {import('../../types/index.js').MeshData}
 */
export function meshToData(mesh) {
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex();
  const matrix = localMatrix(mesh);
  const vertex = new THREE.Vector3();
  const vertices = [];
  const faces = [];
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).applyMatrix4(matrix);
    vertices.push([Math.fround(vertex.x), Math.fround(vertex.y), Math.fround(vertex.z)]);
  }
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      faces.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
    }
  } else {
    for (let i = 0; i < position.count; i += 3) faces.push([i, i + 1, i + 2]);
  }
  return { vertices, faces };
}

/**
 * Check plain vertex/face data and return flat positions and triangle indices,
 * without creating Three.js objects. Quads are split into two triangles.
 * @internal
 * @param {import('../../types/index.js').MeshData} data
 * @returns {{positions: number[], indices: number[]}}
 * @throws {ModelError} A vertex is not three Float32-representable finite numbers
 *   (numeric strings, null and booleans are rejected),
 *   or a face is not a triangle/quad of existing vertex indices
 */
export function meshArraysFromData(data) {
  if (!isRecord(data) || !Array.isArray(data.vertices) || !Array.isArray(data.faces)) {
    throw new ModelError('Expected vertices/faces arrays', 'invalid_mesh');
  }
  const vertexCount = data.vertices.length;
  const positions = [];
  data.vertices.forEach((vertex, i) => {
    if (
      !Array.isArray(vertex) ||
      vertex.length !== 3 ||
      !vertex.every((value) => typeof value === 'number' && Number.isFinite(Math.fround(value)))
    ) {
      throw new ModelError(
        'Expected XYZ coordinates representable by finite Float32 mesh buffers',
        'invalid_vertex',
        `vertices[${i}]`
      );
    }
    positions.push(vertex[0], vertex[1], vertex[2]);
  });
  const indices = [];
  data.faces.forEach((face, i) => {
    if (
      !Array.isArray(face) ||
      (face.length !== 3 && face.length !== 4) ||
      face.some((value) => !Number.isSafeInteger(value) || value < 0 || value >= vertexCount)
    ) {
      throw new ModelError(
        'Expected a triangle/quad of existing vertex indices',
        'invalid_face',
        `faces[${i}]`
      );
    }
    indices.push(face[0], face[1], face[2]);
    if (face.length === 4) indices.push(face[0], face[2], face[3]);
  });
  return { positions, indices };
}

/**
 * Create a mesh from plain vertex/face data. Unknown keys are dropped.
 * JS adaptation: quads are triangulated for BufferGeometry, normals are computed
 * and a default rendering material is created. Rhino keeps quad faces.
 * @param {import('../../types/index.js').MeshData} data
 * @returns {THREE.Mesh}
 * @throws {ModelError} A vertex is not three Float32-representable finite numbers
 *   (numeric strings, null and booleans are rejected),
 *   or a face is not a triangle/quad of existing vertex indices
 */
export function meshFromData(data) {
  const { positions, indices } = meshArraysFromData(data);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  return new THREE.Mesh(geometry, material);
}
