/** WaspJS tests — right-handed Plane and Connection frames and planeToPlane docking. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import {
  Aggregation,
  Collider,
  Connection,
  ModelError,
  Part,
  Plane,
  Rule,
  meshToData,
  planeToPlane,
  transformToData,
} from '../index.js';
import corpus from './fixtures/gh-plane-cases.json';
import reference from './fixtures/gh-plane-reference.json';
import legacy from './fixtures/gh-plane-legacy.json';
import minimal from './fixtures/minimal-part.json';
import { clone, expectNumeric, matrixFromRows, translation } from './helpers/data.js';

const vector = (values) => new THREE.Vector3().fromArray(values);
const frame = (plane) => plane.toData();
const expectFrame = (actual, expected, tolerance = 1e-8) =>
  expectNumeric(actual, expected, tolerance);
const determinant = (plane) =>
  new THREE.Matrix4().makeBasis(plane.xAxis, plane.yAxis, plane.zAxis).determinant();
const rigid = matrixFromRows(corpus.rigid_transform);
const fromXZ = (data) => new Plane(vector(data.origin), vector(data.xaxis), vector(data.zaxis));

/** A 2×1×1 box with ±X face connections read as X/Z, X/Y or old XYZ records. */
function facePart(name, mode) {
  const connections = ['positive', 'negative'].map((key, id) => {
    const old = legacy.face_planes[key];
    const canonical = { ...clone(old), zaxis: old.zaxis.map((value) => -value) };
    const plane =
      mode === 'xz' ? fromXZ(canonical) : Plane.fromData(mode === 'legacy' ? old : canonical);
    return new Connection(plane, 'any', name, id);
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1));
  return new Part(
    name,
    mesh,
    connections,
    new Collider([], false, false, [], []),
    [],
    1,
    null,
    null
  );
}

const observations = {
  provenance: { kind: 'waspjs-plane-observation' },
  planes: {},
  placements: {},
};
for (const spec of corpus.planes) {
  const connection = new Connection(Plane.fromData(spec), 'default', 'A', 0);
  observations.planes[spec.id] = {
    plane: frame(connection.plane),
    flip: frame(connection.flipPlane),
    copy: frame(connection.copy().plane),
    transformed: frame(connection.transform(rigid).plane),
  };
}
for (const spec of corpus.placements) {
  const sourceData = corpus.planes.find((item) => item.id === spec.source);
  const targetData = corpus.planes.find((item) => item.id === spec.target);
  const source = new Connection(Plane.fromData(sourceData), 'default', 'A', 0);
  const target = new Connection(Plane.fromData(targetData), 'default', 'B', 0);
  const transform = planeToPlane(source.flipPlane, target.plane);
  const raw = {
    ...clone(minimal),
    connections: [{ plane: sourceData, type: 'default', part: 'A', id: 0 }],
  };
  observations.placements[spec.id] = {
    matrix: transformToData(transform),
    connection: frame(source.transform(transform).plane),
    geometry: meshToData(Part.fromData(raw).transform(transform).geo),
  };
}
// Optional second leg: native GH readers check the JS observations.
if (process.env.WASP_PLANE_OUTPUT) {
  writeFileSync(process.env.WASP_PLANE_OUTPUT, `${JSON.stringify(observations, null, 2)}\n`);
}

describe('Connection planes against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_version).toBe('0.7.003');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
  });

  describe.each(corpus.planes.map((spec) => [spec.id, spec]))('%s', (id, spec) => {
    const expected = reference.planes[id];

    it('reads GH X/Y axes as a right-handed plane', () => {
      const plane = Plane.fromData(spec);
      expectFrame(frame(plane), expected.plane);
      expect(determinant(plane)).toBeCloseTo(1, 10);
    });

    it('keeps the requested normal when constructed from X and Z', () => {
      expectFrame(frame(fromXZ(expected.plane)), expected.plane);
    });

    it('reads consistent X/Y/Z and X/Z-only records', () => {
      expectFrame(frame(Plane.fromData(expected.plane)), expected.plane);
      const { origin, xaxis, zaxis } = expected.plane;
      expectFrame(frame(Plane.fromData({ origin, xaxis, zaxis })), expected.plane);
    });

    it('normalizes an old XYZ export, keeping origin and X/Y', () => {
      const input = clone(legacy.planes[id]);
      const before = clone(input);
      const restored = Plane.fromData(input);
      expectFrame(frame(restored), expected.plane);
      expect(input).toEqual(before);
      expectFrame(frame(Plane.fromData(restored.toData())), expected.plane);
    });

    it('copies and flips the Connection as GH does', () => {
      expectFrame(observations.planes[id].copy, expected.copy);
      expectFrame(observations.planes[id].flip, expected.flip);
      const connection = new Connection(Plane.fromData(spec), 'default', 'A', 0);
      const doubleFlip = new Connection(connection.flipPlane, 'default', 'A', 0).flipPlane;
      expectFrame(frame(doubleFlip), expected.plane);
    });

    it('transforms the whole frame rigidly without changing its source', () => {
      const source = Plane.fromData(spec);
      const before = frame(source);
      expectFrame(observations.planes[id].transformed, expected.transformed);
      source.transform(rigid);
      expect(frame(source)).toEqual(before);
      const copy = source.copy();
      copy.origin.x += 1;
      expect(frame(source)).toEqual(before);
    });
  });

  it.each(corpus.placements.map((spec) => spec.id))(
    '%s: planeToPlane docking matches Rhino',
    (id) => {
      const actual = observations.placements[id];
      const expected = reference.placements[id];
      expectFrame(actual.matrix, expected.matrix);
      expectFrame(actual.connection, expected.connection);
      // Rhino meshes store single-precision vertices; compare those at 1e-5.
      expectFrame(actual.geometry, expected.geometry, 1e-5);
    }
  );
});

describe('Connection plane records', () => {
  it.each([
    ['xz', 'xz'],
    ['xy', 'xy'],
    ['legacy', 'legacy'],
    ['xz', 'xy'],
    ['legacy', 'xz'],
  ])('places the same box with %s parent and %s child connections', (parent, child) => {
    const aggregation = new Aggregation(
      'mixed-planes',
      [facePart('A', parent), facePart('B', child)],
      [new Rule('A', 0, 'B', 1)],
      42
    );
    aggregation.placeFirstPart('A');
    const placed = aggregation.placePartAtConnection(0, 0, 'B', 1).value;
    expect(placed).not.toBeNull();
    expectFrame(placed.transformation.elements, translation(2, 0, 0).elements);
    const parentPlane = aggregation.aggregatedParts[0].connections[0].plane;
    const childPlane = placed.connections[1].plane;
    expectFrame(childPlane.origin.toArray(), parentPlane.origin.toArray());
    expect(childPlane.zAxis.dot(parentPlane.zAxis)).toBeCloseTo(-1, 10);
  });

  it('does not depend on a Y-up or Z-up camera', () => {
    for (const up of [
      [0, 1, 0],
      [0, 0, 1],
    ]) {
      const camera = new THREE.PerspectiveCamera();
      camera.up.fromArray(up);
      camera.position.set(5, 6, 7);
      camera.lookAt(0, 0, 0);
      expectFrame(frame(Plane.fromData(corpus.planes[0])), reference.planes.world_xy.plane);
    }
  });

  it('rejects a Z axis unrelated to the X/Y normal instead of choosing a hidden rotation', () => {
    expect(() => Plane.fromData({ ...corpus.planes[0], zaxis: [1, 0, 0] })).toThrow(/zaxis/i);
  });

  it('rejects degenerate, non-finite and missing axes', () => {
    expect(() => Plane.fromData({ ...corpus.planes[0], yaxis: [2, 0, 0] })).toThrow(ModelError);
    expect(() => fromXZ({ ...reference.planes.world_xy.plane, zaxis: [0, 0, 0] })).toThrow(
      ModelError
    );
    expect(() => Plane.fromData({ ...corpus.planes[0], xaxis: [NaN, 0, 0] })).toThrow(ModelError);
    expect(() => Plane.fromData(null)).toThrow(ModelError);
  });
});
