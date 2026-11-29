/** WaspJS tests — mesh records, mesh ownership of copies and triangle intersection precision. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import {
  Aggregation,
  Collider,
  Part,
  checkMeshesIntersection,
  meshFromData,
  meshToData,
  transformToData,
} from '../index.js';
import minimal from './fixtures/minimal-part.json';
import { clone, thrown, translation } from './helpers/data.js';

const placement = () => translation(10, 20, 30);
const labelledPart = () =>
  Part.fromData({
    ...clone(minimal),
    attributes: [
      {
        class_type: 'Attribute',
        name: 'label',
        transformable: false,
        values: [{ type: 'Dictionary', valid: true, value: { label: 'base' } }],
      },
    ],
  });
const meshes = (part) => [part.geo, ...part.collider.geometry];
const vertices = (mesh) => meshToData(mesh).vertices;
const array = (attribute) =>
  attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array;

function expectSeparateGeometry(copy, source) {
  expect(copy).not.toBe(source);
  expect(copy.geometry).not.toBe(source.geometry);
  for (const key of Object.keys(source.geometry.attributes)) {
    const a = copy.geometry.getAttribute(key);
    const b = source.geometry.getAttribute(key);
    expect(array(a).buffer).not.toBe(array(b).buffer);
    expect(Array.from(array(a))).toEqual(Array.from(array(b)));
  }
  if (source.geometry.index) {
    expect(copy.geometry.index.array.buffer).not.toBe(source.geometry.index.array.buffer);
    expect(Array.from(copy.geometry.index.array)).toEqual(Array.from(source.geometry.index.array));
  }
}

function expectVertices(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((point, i) =>
    point.forEach((value, axis) => expect(actual[i][axis]).toBeCloseTo(value, 6))
  );
}

function meshState(mesh) {
  return {
    positions: Array.from(mesh.geometry.getAttribute('position').array),
    matrix: mesh.matrix.toArray(),
    matrixWorld: mesh.matrixWorld.toArray(),
    position: mesh.position.toArray(),
    quaternion: mesh.quaternion.toArray(),
    scale: mesh.scale.toArray(),
    matrixWorldNeedsUpdate: mesh.matrixWorldNeedsUpdate,
  };
}

describe('meshToData and meshFromData', () => {
  // The minimal-part triangle placed by a quarter turn about Z and a (10, 20, 30) shift.
  const placedVertices = [
    [10, 20, 30],
    [10, 21, 30],
    [9, 20, 30],
  ];
  const quarterTurn = () =>
    new THREE.Matrix4().set(0, -1, 0, 10, 1, 0, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1);

  it('round-trips an indexed BufferGeometry', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshStandardMaterial());
    const restored = meshFromData(meshToData(mesh));
    expect(restored.geometry.getAttribute('position').count).toBe(
      mesh.geometry.getAttribute('position').count
    );
    expect(restored.geometry.getIndex().count).toBe(mesh.geometry.getIndex().count);
  });

  it.each([true, false])(
    'writes pending local TRS but not scene-parent transforms (indexed=%s)',
    (indexed) => {
      const mesh = meshFromData(minimal.geometry);
      if (!indexed) mesh.geometry = mesh.geometry.toNonIndexed();
      mesh.position.set(10, 20, 30);
      mesh.rotation.z = Math.PI / 2;
      const parent = new THREE.Group();
      parent.position.set(1000, 2000, 3000);
      parent.add(mesh);
      const before = meshState(mesh);
      expectVertices(meshToData(mesh).vertices, placedVertices);
      expect(meshToData(mesh).faces).toEqual([[0, 1, 2]]);
      expect(meshState(mesh)).toEqual(before);
    }
  );

  it('writes an explicit matrix when automatic matrix updates are off', () => {
    const mesh = meshFromData(minimal.geometry);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(quarterTurn());
    mesh.position.set(1000, 2000, 3000);
    const before = meshState(mesh);
    expectVertices(meshToData(mesh).vertices, placedVertices);
    expect(meshState(mesh)).toEqual(before);
  });

  it('rejects non-triangle or out-of-range faces and non-finite vertices with a path', () => {
    const mesh = {
      vertices: [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
      faces: [[0, 1, 2]],
    };
    expect(meshFromData(mesh).geometry.index.count).toBe(3);
    expect(thrown(() => meshFromData({ ...mesh, faces: [[0, 1]] }))).toMatchObject({
      name: 'ModelError',
      code: 'invalid_face',
      path: 'faces[0]',
    });
    expect(thrown(() => meshFromData({ ...mesh, faces: [[0, 1, 3]] }))).toMatchObject({
      code: 'invalid_face',
    });
    const vertices = [[0, 0, NaN], ...mesh.vertices.slice(1)];
    expect(thrown(() => meshFromData({ ...mesh, vertices }))).toMatchObject({
      code: 'invalid_vertex',
      path: 'vertices[0]',
    });
  });

  it('accepts only numbers as vertex coordinates, not values that coerce to them', () => {
    const faces = [[0, 1, 2]];
    for (const value of [null, '', '1', true, [], [1]]) {
      const vertices = [
        [0, 0, 0],
        [1, 0, 0],
        [0, value, 0],
      ];
      expect(thrown(() => meshFromData({ vertices, faces }))).toMatchObject({
        code: 'invalid_vertex',
        path: 'vertices[2]',
      });
    }
  });
});

describe('Part mesh ownership', () => {
  const duplicates = {
    copy: (source) => source.copy(),
    transform: (source) => source.transform(placement()),
    light_import: (source) => {
      const data = source.toData(false);
      data.transform = transformToData(placement());
      data.connections = source.connections.map((connection) =>
        connection.transform(placement()).toData()
      );
      return Part.fromData(data, source);
    },
  };

  it.each(Object.keys(duplicates))(
    '%s: vertex, index and normal edits stay on their own instance',
    (name) => {
      const duplicate = duplicates[name];
      const source = labelledPart();
      const before = clone(source.toData());
      const a = duplicate(source);
      const b = duplicate(source);
      const beforeB = clone(b.toData());
      meshes(source).forEach((original, i) => {
        const copied = meshes(a)[i];
        expectSeparateGeometry(copied, original);
        const sourceNormals = Array.from(original.geometry.getAttribute('normal').array);
        copied.geometry.getAttribute('position').setXYZ(0, 99, 98, 97);
        copied.geometry.getAttribute('normal').setXYZ(0, 0, 1, 0);
        copied.geometry.index.setX(0, 2);
        expect(Array.from(original.geometry.getAttribute('normal').array)).toEqual(sourceNormals);
      });
      expect(source.toData()).toEqual(before);
      expect(b.toData()).toEqual(beforeB);
      const beforeA = clone(a.toData());
      source.geo.geometry.getAttribute('position').setX(1, -123);
      source.collider.geometry[0].geometry.index.setX(0, 1);
      expect(a.toData()).toEqual(beforeA);
      expect(b.toData()).toEqual(beforeB);
    }
  );

  it.each(Object.keys(duplicates))(
    '%s: keeps placement, connection frames and independent attributes',
    (name) => {
      const source = labelledPart();
      const before = clone(source.toData());
      const result = duplicates[name](source);
      const matrix = name === 'copy' ? new THREE.Matrix4() : placement();
      meshes(source).forEach((mesh, i) => {
        const expected = vertices(mesh).map((point) =>
          new THREE.Vector3(...point).applyMatrix4(matrix).toArray()
        );
        expectVertices(vertices(meshes(result)[i]), expected);
      });
      expect(result.transformation.elements).toEqual(matrix.elements);
      expect(result.connections[0].toData()).toEqual(
        source.connections[0].transform(matrix).toData()
      );
      expect(result.attributes).toEqual(source.attributes);
      result.attributes[0].values[0].value.label = 'changed';
      expect(source.toData()).toEqual(before);
    }
  );

  it('keeps the local mesh placement and shares material objects', () => {
    const source = labelledPart();
    source.geo.position.set(10, 20, 30);
    source.geo.updateMatrix();
    source.geo.material = [source.geo.material, new THREE.MeshStandardMaterial()];
    const copy = source.copy();
    expect(copy.geo.position.toArray()).toEqual(source.geo.position.toArray());
    expect(copy.geo.matrix.elements).toEqual(source.geo.matrix.elements);
    expect(copy.toData()).toEqual(source.toData());
    expect(copy.geo.material).not.toBe(source.geo.material);
    expect(copy.geo.material[0]).toBe(source.geo.material[0]);
  });

  it('keeps the base Part and placed Part buffers independent', () => {
    const source = labelledPart();
    const aggregation = new Aggregation('ownership', [source], [], 42);
    const before = clone(source.toData());
    const placed = aggregation.placeFirstPart('A').value;
    placed.geo.geometry.getAttribute('position').setX(0, 55);
    placed.collider.geometry[0].geometry.getAttribute('position').setX(0, 66);
    expect(source.toData()).toEqual(before);
  });

  it('isolates interleaved vertex data, UVs and morph attributes', () => {
    const source = labelledPart();
    const geometry = source.geo.geometry;
    const data = new THREE.InterleavedBuffer(
      new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1]),
      6
    );
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0));
    geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(data, 3, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    geometry.morphAttributes.position = [
      new THREE.Float32BufferAttribute([0, 0, 1, 1, 0, 1, 0, 1, 1], 3),
    ];
    const before = Array.from(data.array);
    const copy = source.copy();
    expectSeparateGeometry(copy.geo, source.geo);
    const copied = copy.geo.geometry;
    copied.getAttribute('position').setX(0, 10);
    copied.getAttribute('normal').setZ(0, -1);
    copied.getAttribute('uv').setX(0, 5);
    copied.morphAttributes.position[0].setZ(0, 2);
    expect(Array.from(data.array)).toEqual(before);
    expect(geometry.getAttribute('uv').getX(0)).toBe(0);
    expect(geometry.morphAttributes.position[0].getZ(0)).toBe(1);
  });

  it('builds collision acceleration for the copy without sharing the source BVH', () => {
    const source = new Part(
      'box',
      new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)),
      [],
      new Collider([]),
      []
    );
    const tree = new MeshBVH(source.geo.geometry);
    source.geo.geometry.boundsTree = tree;
    const copy = source.copy();
    expect(copy.geo.geometry.boundsTree).toBeUndefined();
    copy.geo.geometry.translate(10, 0, 0);
    const probe = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    probe.position.x = 0.25;
    probe.updateMatrixWorld(true);
    expect(checkMeshesIntersection(copy.geo, probe)).toBe(false);
    expect(checkMeshesIntersection(source.geo, probe)).toBe(true);
    expect(source.geo.geometry.boundsTree).toBe(tree);
    expect(copy.geo.geometry.boundsTree).not.toBe(tree);
  });
});

describe('Collider mesh ownership', () => {
  it.each(['copy', 'transform'])(
    '%s isolates every collider mesh and keeps connection options',
    (method) => {
      const source = labelledPart();
      const collider = new Collider(
        [source.geo, ...source.collider.geometry],
        true,
        true,
        [source.connections[0], source.connections[0].copy()],
        [0, 1]
      );
      const before = clone(collider.toData());
      const duplicate = () =>
        method === 'copy' ? collider.copy() : collider.transform(placement(), true, true);
      const a = duplicate();
      const b = duplicate();
      const beforeB = clone(b.toData());
      for (const [i, mesh] of a.geometry.entries()) {
        expectSeparateGeometry(mesh, collider.geometry[i]);
        mesh.geometry.getAttribute('position').setXYZ(0, 9, 8, 7);
        mesh.geometry.index.setX(0, 2);
      }
      expect(a).toMatchObject({
        multiple: true,
        checkAll: true,
        setConnections: true,
        validConnections: [0, 1],
      });
      const expectedConnections = collider.connections.map((connection) =>
        (method === 'copy' ? connection : connection.transform(placement())).toData()
      );
      expect(a.connections.map((connection) => connection.toData())).toEqual(expectedConnections);
      a.validConnections.push(2);
      a.connections[0].plane.origin.x = -99;
      expect(collider.toData()).toEqual(before);
      expect(b.toData()).toEqual(beforeB);
    }
  );
});

describe('checkMeshesIntersection precision', () => {
  // The main triangles lie in different planes that meet at z=0. The first reaches that
  // line only at the origin; the second reaches it at x=y between 7.1 and 14, so they are
  // disjoint. Distant auxiliary triangles make the mesh bounds overlap, so the triangle
  // predicate must decide correctly.
  const first = [
    [4, 10, -12.6],
    [-3, 3, -12.6],
    [0, 0, 0],
    [100, 100, 10],
    [101, 100, 11],
    [100, 101, 10],
  ];
  const second = [
    [9, 5, 13],
    [14, 14, 0],
    [7.1, 7.1, 0],
    [-100, -100, -10],
    [-101, -100, -11],
    [-100, -101, -10],
  ];
  const triangles = (points, pose = new THREE.Matrix4()) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    const mesh = new THREE.Mesh(geometry);
    mesh.applyMatrix4(pose);
    return mesh;
  };
  const poses = [
    new THREE.Matrix4(),
    translation(2494.54528093338, 5344.425363000482, 596.4084318839014),
    translation(3000, 4500, 1000).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 4)),
    translation(-2000, 1500, -500)
      .multiply(new THREE.Matrix4().makeRotationX(0.37))
      .multiply(new THREE.Matrix4().makeRotationZ(0.61)),
  ].map((pose, index) => [index, pose]);

  it.each(poses)(
    'separates triangles meeting only along a tangent line at pose %i, in both orders',
    (_index, pose) => {
      const a = triangles(first, pose);
      const b = triangles(second, pose);
      const before = [meshToData(a), meshToData(b)];
      for (let repeat = 0; repeat < 3; repeat++) {
        expect(checkMeshesIntersection(a, b)).toBe(false);
        expect(checkMeshesIntersection(b, a)).toBe(false);
      }
      expect([meshToData(a), meshToData(b)]).toEqual(before);
      expect(a.geometry.boundsTree).toBeUndefined();
      expect(b.geometry.boundsTree).toBeUndefined();
    }
  );

  it.each(poses)('tells a real thin overlap from a gap after rigid pose %i', (_index, pose) => {
    const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    a.applyMatrix4(pose);
    for (const [gap, expected] of [
      [0.02, false],
      [-0.002, true],
    ]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
      b.applyMatrix4(pose.clone().multiply(translation(1 + gap, 0, 0)));
      expect(checkMeshesIntersection(a, b)).toBe(expected);
      expect(checkMeshesIntersection(b, a)).toBe(expected);
    }
  });

  it('detects a non-coplanar crossing only one millionth of a unit deep', () => {
    const a = triangles([
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ]);
    const b = triangles([
      [0.25, 0.25, -1e-6],
      [0.75, 0.25, 1e-6],
      [0.25, 0.75, 1e-6],
    ]);
    expect(checkMeshesIntersection(a, b)).toBe(true);
    expect(checkMeshesIntersection(b, a)).toBe(true);
  });
});
