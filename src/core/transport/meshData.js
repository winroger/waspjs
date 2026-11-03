/** WaspJS — Mesh JSON conversion; GH-Wasp utilities mesh_to_data/mesh_from_data. */
import * as THREE from 'three';

/**
 * Convert a mesh to plain vertex/face data with its local placement baked in.
 * Scene-parent transforms are presentation state, not part of the WASP data.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::mesh_to_data.
 * JS adaptation: bake Three.js local placement because Rhino stores mesh vertices
 * in their placed coordinates; support indexed and non-indexed BufferGeometry.
 * @param {THREE.Mesh} mesh
 * @returns {import('../../types/index.js').MeshData}
 */
export function meshToData(mesh) {
  const geom = mesh.geometry;
  const data = { vertices: [], faces: [] };
  // Compose pending TRS without updating/mutating the mesh or its shared geometry.
  // Already placed inline geometry has an identity mesh matrix on import.
  const transform = mesh.matrixAutoUpdate
    ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    : mesh.matrix;
  const vertex = new THREE.Vector3();

  if (geom.isBufferGeometry) {
    const pos = geom.getAttribute('position');
    const index = geom.getIndex();
    for (let i = 0; i < pos.count; i++) {
      data.vertices.push(vertex.fromBufferAttribute(pos, i).applyMatrix4(transform).toArray());
    }
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        data.faces.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        data.faces.push([i, i + 1, i + 2]);
      }
    }
    return data;
  }

  // Legacy Geometry path
  geom.vertices.forEach((v) =>
    data.vertices.push(vertex.copy(v).applyMatrix4(transform).toArray())
  );
  geom.faces.forEach((f) => {
    const face = [f.a, f.b, f.c];
    if (f.d !== undefined) face.push(f.d);
    data.faces.push(face);
  });
  return data;
}

/**
 * Create a mesh from plain vertex/face data.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::mesh_from_data.
 * JS adaptation: triangulate quads for BufferGeometry, compute normals and create
 * a default rendering material. Rhino retains mesh quad faces.
 * @param {import('../../types/index.js').MeshData} data
 * @returns {THREE.Mesh}
 */
export function meshFromData(data) {
  const geometry = new THREE.BufferGeometry();

  const vertices = [];
  const indices = [];

  data.vertices.forEach((v) => {
    vertices.push(v[0], v[1], v[2]);
  });

  data.faces.forEach((f) => {
    if (f.length === 3) {
      indices.push(f[0], f[1], f[2]);
    } else if (f.length === 4) {
      indices.push(f[0], f[1], f[2], f[0], f[2], f[3]);
    }
  });
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);

  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });

  return new THREE.Mesh(geometry, material);
}
