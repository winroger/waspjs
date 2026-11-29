/** WaspJS tests — Part center, dimension and Connection owners against GH-Wasp. */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import {
  Aggregation,
  Collider,
  Connection,
  Graph,
  Part,
  Plane,
  Rule,
  meshFromData,
  meshToData,
} from '../index.js';
import centroidCorpus from './fixtures/gh-centroid-cases.json';
import centroidReference from './fixtures/gh-centroid-reference.json';
import dimensionCorpus from './fixtures/gh-line-dimension-cases.json';
import dimensionReference from './fixtures/gh-dimension-reference.json';
import minimal from './fixtures/minimal-part.json';
import { clone, matrixFromRows, translation } from './helpers/data.js';

const pose = new THREE.Matrix4().set(0, -1, 0, 10, 1, 0, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1);

describe('Part center against GH-Wasp', () => {
  const rigid = matrixFromRows(centroidCorpus.rigid_transform);
  const nonuniform = matrixFromRows(centroidCorpus.nonuniform_transform);
  const centroidPart = (mesh, dim = 17) =>
    new Part('centroid', mesh, [], new Collider([]), [], dim);
  const expectCenter = (actual, expected) =>
    actual.toArray().forEach((value, i) => expect(value).toBeCloseTo(expected[i], 7));

  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(centroidReference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(centroidReference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
  });

  it.each(
    centroidCorpus.cases.flatMap((spec) => [true, false].map((indexed) => [spec.id, indexed, spec]))
  )('%s (indexed=%s): matches the GH surface centroid', (id, indexed, spec) => {
    const mesh = meshFromData(spec.geometry);
    if (!indexed) mesh.geometry = mesh.geometry.toNonIndexed();
    const before = meshToData(mesh);
    const part = centroidPart(mesh);
    expectCenter(part.center, centroidReference.cases[id].center);
    expect(part.dim).toBe(17);
    expect(meshToData(mesh)).toEqual(before);
  });

  it.each(centroidCorpus.cases.map((spec) => [spec.id, spec]))(
    '%s: matches GH through copy, rigid transform and Light import without moving the source',
    (id, spec) => {
      const part = centroidPart(meshFromData(spec.geometry));
      const before = part.center.toArray();
      const copy = part.copy();
      const placed = part.transform(rigid);
      const light = Part.fromData(placed.toData(false, false), part);
      expectCenter(copy.center, centroidReference.cases[id].copy);
      expectCenter(placed.center, centroidReference.cases[id].rigid);
      expectCenter(part.transformCenter(rigid), centroidReference.cases[id].transform_center);
      expectCenter(light.center, centroidReference.cases[id].rigid);
      expect(part.center.toArray()).toEqual(before);
      expect(copy.center).not.toBe(part.center);
    }
  );

  it('reweights differently oriented faces after nonuniform scaling, ignoring scene parents', () => {
    const spec = centroidCorpus.cases.find((item) => item.id === 'different_face_planes');
    const expected = centroidReference.cases[spec.id];
    const mesh = meshFromData(spec.geometry);
    mesh.applyMatrix4(nonuniform);
    const parent = new THREE.Group();
    parent.position.set(100, 200, 300);
    parent.add(mesh);
    parent.updateMatrixWorld(true);
    const part = centroidPart(mesh);
    expectCenter(part.center, expected.nonuniform);
    expectCenter(
      centroidPart(meshFromData(spec.geometry)).transform(nonuniform).center,
      expected.nonuniform
    );
    const merelyTransformed = new THREE.Vector3(...expected.center).applyMatrix4(nonuniform);
    expect(part.center.distanceTo(merelyTransformed)).toBeGreaterThan(1);
  });

  it.each(centroidCorpus.degenerate_cases.map((spec) => [spec.id, spec]))(
    '%s: matches the Rhino zero-area centroid at the origin',
    (id, spec) => {
      const part = centroidPart(meshFromData(spec.geometry));
      expectCenter(part.center, centroidReference.cases[id].center);
      expectCenter(part.transform(rigid).center, centroidReference.cases[id].rigid);
      expect(part.dim).toBe(17);
    }
  );

  it('ignores unused vertices and zero-area faces instead of weighting by vertex count', () => {
    const mesh = meshFromData({
      vertices: [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [100, 100, 100],
      ],
      faces: [
        [0, 1, 2],
        [0, 0, 0],
      ],
    });
    expectCenter(centroidPart(mesh).center, [1 / 3, 1 / 3, 0]);
  });
});

describe('Part dimension against GH-Wasp', () => {
  function dimensionPart(spec, indexed = true, placed = false) {
    const mesh = (data) => {
      const result = meshFromData(data);
      if (!indexed) result.geometry = result.geometry.toNonIndexed();
      if (placed) result.applyMatrix4(pose);
      return result;
    };
    // The GH AdvancedPart case measures the primary collider only, as a Part does.
    const body = new Collider(spec.colliders.map(mesh), spec.multiple ?? false);
    const args = [spec.id, mesh(spec.display), [], body, []];
    if (Object.hasOwn(spec, 'dim')) args.push(spec.dim);
    return new Part(...args);
  }
  function expectMeasured(part, expected) {
    part.center.toArray().forEach((value, i) => expect(value).toBeCloseTo(expected.center[i], 6));
    expect(part.dim).toBeCloseTo(expected.dim, 6);
  }
  function graphParts(dim) {
    const spec = dimensionCorpus.graph;
    return [0, 1].map((id) => {
      const display = meshFromData(spec.display);
      const body = meshFromData(spec.collider);
      display.position.x = id * spec.separation;
      body.position.x = id * spec.separation;
      const plane = new Plane(
        new THREE.Vector3(...spec.connection),
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, 0, 1)
      );
      return new Part(
        'P',
        display,
        [new Connection(plane, 'x', 'P', 0)],
        new Collider([body]),
        [],
        dim,
        id
      );
    });
  }

  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(dimensionReference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(dimensionReference.provenance.source_files_verified).toBe(15);
    expect(dimensionReference.provenance.gh_commit).toBe(
      '9bf05acd945e8581244a6ef3bf5a0733018c9b6d'
    );
  });

  const cases = dimensionCorpus.dimension_cases
    .filter((spec) => spec.id !== 'empty_collider')
    // Converting to a triangle soup drops unreferenced vertices, so raw meshes stay indexed.
    .flatMap((spec) => (spec.raw_mesh ? [true] : [true, false]).map((indexed) => [spec, indexed]))
    .flatMap(([spec, indexed]) => [false, true].map((placed) => [spec.id, indexed, placed, spec]));
  it.each(cases)(
    '%s (indexed=%s, placed=%s): matches the GH dim and centroid',
    (id, indexed, placed, spec) => {
      const expected = dimensionReference.cases[id];
      expectMeasured(dimensionPart(spec, indexed, placed), placed ? expected.posed : expected);
    }
  );

  it('falls back to a finite display-mesh radius without primary collider vertices', () => {
    const spec = dimensionCorpus.dimension_cases.find((item) => item.id === 'empty_collider');
    expect(dimensionReference.cases.empty_collider.dim).toBeNull();
    expect(dimensionPart(spec).dim).toBeCloseTo(Math.sqrt(3.25), 8);
    const withoutCollider = new Part('no-collider', meshFromData(spec.display), [], null, []);
    expect(withoutCollider.dim).toBeCloseTo(Math.sqrt(3.25), 8);
  });

  it('uses four times the display bounding radius for an empty collider unless dim is explicit', () => {
    const mesh = meshFromData(centroidCorpus.cases[0].geometry);
    mesh.scale.set(2, 3, 4);
    mesh.geometry.computeBoundingSphere();
    const radius = mesh.geometry.boundingSphere.radius;
    expect(new Part('null', mesh, [], new Collider([]), [], null).dim).toBe(radius * 4);
    expect(new Part('explicit', mesh, [], new Collider([]), [], 123).dim).toBe(123);
    expect(new Part('default', mesh, [], new Collider([]), []).dim).toBe(radius * 4);
  });

  it.each([0, 23])(
    'keeps an explicit dim %s through copy, transform and Full/Light import',
    (dim) => {
      const spec = {
        ...dimensionCorpus.dimension_cases.find((item) => item.id === 'default'),
        dim,
      };
      const part = dimensionPart(spec);
      const placed = part.transform(pose);
      expect(part.copy().dim).toBe(dim);
      expect(placed.dim).toBe(dim);
      expect(Part.fromData(placed.toData()).dim).toBe(dim);
      expect(Part.fromData(placed.toData(false), part).dim).toBe(dim);
    }
  );

  it('does not change caller matrices, vertices, indices or geometry bounds', () => {
    const display = meshFromData(dimensionCorpus.graph.display);
    const body = meshFromData(dimensionCorpus.graph.collider);
    display.position.set(10, 20, 30);
    body.position.copy(display.position);
    const matrices = [display.matrix.clone(), body.matrix.clone()];
    const position = body.geometry.getAttribute('position');
    const index = body.geometry.index;
    const positions = Array.from(position.array);
    const indices = Array.from(index.array);
    const part = new Part('ownership', display, [], new Collider([body]), []);
    expect(part.dim).toBeCloseTo(Math.sqrt(37), 7);
    expect(display.matrix).toEqual(matrices[0]);
    expect(body.matrix).toEqual(matrices[1]);
    expect(body.geometry.getAttribute('position')).toBe(position);
    expect(body.geometry.index).toBe(index);
    expect(Array.from(position.array)).toEqual(positions);
    expect(Array.from(index.array)).toEqual(indices);
    expect(display.geometry.boundingBox).toBeNull();
    expect(display.geometry.boundingSphere).toBeNull();
  });

  it('uses manual mesh matrices and ignores scene-parent presentation', () => {
    const spec = dimensionCorpus.dimension_cases.find((item) => item.id === 'default');
    const display = meshFromData(spec.display);
    const body = meshFromData(spec.colliders[0]);
    for (const mesh of [display, body]) {
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(pose);
    }
    const scene = new THREE.Group();
    scene.position.x = 100;
    scene.add(display, body);
    expectMeasured(
      new Part('manual', display, [], new Collider([body]), []),
      dimensionReference.cases.default.posed
    );
  });

  it('rejects a nonfinite automatic dim but keeps an explicit one', () => {
    const display = meshFromData(dimensionCorpus.graph.display);
    const body = meshFromData(dimensionCorpus.graph.collider);
    body.geometry.getAttribute('position').setX(0, Infinity);
    const collider = new Collider([body]);
    expect(() => new Part('invalid-radius', display, [], collider, [])).toThrow(
      /nonfinite collider/
    );
    expect(new Part('explicit-radius', display, [], collider, [], 7).dim).toBe(7);
    display.geometry.getAttribute('position').setX(0, Infinity);
    expect(() => new Part('invalid-fallback', display, [], null, [])).toThrow(/nonfinite display/);
  });

  it('finds the GH graph edges that a default radius of 1 would miss', () => {
    const graph = (dim) =>
      Graph.fromAggregation({ aggregatedParts: graphParts(dim), rules: [] }).toData();
    expect(graph(undefined)).toEqual(dimensionReference.graph);
    expect(graph(null)).toEqual(dimensionReference.graph);
    expect(graph(1)).toEqual(dimensionReference.explicit_small_graph);
  });
});

describe('Part Connection owners', () => {
  const metadata = (connections) => connections.map(({ part, id, type }) => ({ part, id, type }));
  const expected = ['0', '1', '2'].map((type, id) => ({ part: 'A', id, type }));
  const incoming = () =>
    ['', 'Previous', 'A'].map((owner, i) =>
      Connection.fromData({
        ...clone(minimal.connections[0]),
        part: owner,
        id: 99 - i,
        type: String(i),
      })
    );
  const ownerPart = (connections = incoming(), name = 'A') =>
    new Part(
      name,
      meshFromData(minimal.geometry),
      connections,
      Collider.fromData(clone(minimal.collider)),
      [],
      1,
      0
    );
  function wrongOwnerData(part, includeGeometry) {
    const data = part.toData(includeGeometry, includeGeometry);
    data.connections.forEach((connection, i) => {
      connection.part = i === 0 ? '' : 'Previous';
      connection.id = 50 + i;
    });
    return data;
  }

  // Optional second leg: native GH readers check the JS observations.
  afterAll(() => {
    if (!process.env.WASP_OWNER_OUTPUT) return;
    const inputs = incoming();
    const part = ownerPart(inputs);
    part.resetPart([new Rule('A', 0, 'B', 1), new Rule('A', 1, 'B', 0)]);
    const alias = ownerPart([Connection.fromData(clone(minimal.connections[0]))]);
    const reused = ownerPart([alias.connections[0]], 'B');
    const observations = {
      direct: metadata(part.connections),
      input_after: metadata(inputs),
      retains_input_references: inputs.every((connection, i) => connection === part.connections[i]),
      active_connections: part.activeConnections,
      copy: metadata(part.copy().connections),
      transformed: metadata(part.transform(translation(10, 20, 30)).connections),
      full_import: metadata(Part.fromData(wrongOwnerData(part, true)).connections),
      light_import: metadata(Part.fromData(wrongOwnerData(part, false), part).connections),
      rule_counts: part.connections.map((connection) => connection.rulesTable.length),
      active_rule_indices: part.connections.map((connection) => connection.activeRules),
      reused_connection_owners: [alias.connections[0].part, reused.connections[0].part],
    };
    writeFileSync(process.env.WASP_OWNER_OUTPUT, `${JSON.stringify(observations, null, 2)}\n`);
  });

  it('assigns its name and sequential IDs to the supplied Connections, including stale owners', () => {
    const inputs = incoming();
    const part = ownerPart(inputs);
    expect(metadata(part.connections)).toEqual(expected);
    expect(metadata(inputs)).toEqual(expected);
    inputs.forEach((connection, i) => expect(part.connections[i]).toBe(connection));
    expect(part.activeConnections).toEqual([0, 1, 2]);
  });

  it.each(['copy', 'transform'])('%s keeps owners and IDs on independent Connections', (method) => {
    const part = ownerPart();
    const before = clone(part.toData());
    const result = method === 'copy' ? part.copy() : part.transform(translation(10, 20, 30));
    expect(metadata(result.connections)).toEqual(expected);
    result.connections.forEach((connection, i) => expect(connection).not.toBe(part.connections[i]));
    result.connections[0].part = 'Changed';
    expect(part.toData()).toEqual(before);
  });

  it.each([true, false])(
    'assigns owners on import without changing the record (Full=%s)',
    (full) => {
      const base = ownerPart();
      const data = wrongOwnerData(base, full);
      const before = clone(data);
      expect(metadata(Part.fromData(data, base).connections)).toEqual(expected);
      expect(data).toEqual(before);
    }
  );

  it('builds Connection rule tables from the assigned owners', () => {
    const part = ownerPart();
    const rules = [
      new Rule('A', 0, 'B', 1),
      new Rule('A', 1, 'B', 0),
      new Rule('Previous', 2, 'B', 0),
    ];
    part.resetPart(rules);
    expect(part.connections.map((connection) => connection.rulesTable)).toEqual([
      [rules[0]],
      [rules[1]],
      [],
    ]);
    expect(part.connections.map((connection) => connection.activeRules)).toEqual([[0], [0], []]);
  });

  it('places a constructed Part through a Rule that needs its assigned owner', () => {
    const box = (name) => {
      const connections = [1, -1].map((sign) => {
        const origin = new THREE.Vector3(sign, 0, 0);
        const plane = new Plane(origin, new THREE.Vector3(0, 1, 0), new THREE.Vector3(sign, 0, 0));
        return new Connection(plane, 'any', '', 99);
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1));
      return new Part(name, mesh, connections, new Collider([]), [], 1);
    };
    const aggregation = new Aggregation(
      'owner',
      [box('A'), box('B')],
      [new Rule('A', 0, 'B', 1)],
      42
    );
    expect(aggregation.placeFirstPart('A').value).not.toBeNull();
    const placed = aggregation.placePartAtConnection(0, 0, 'B', 1).value;
    expect(placed.connections.map((connection) => connection.part)).toEqual(['B', 'B']);
    expect(placed.transformation.elements).toEqual(translation(2, 0, 0).elements);
    expect(placed.parent).toBe(0);
  });
});
