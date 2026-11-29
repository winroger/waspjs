/** WaspJS tests — GH wire records of model classes, placed geometry and posed base Parts. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  Aggregation,
  Attribute,
  Collider,
  Connection,
  Part,
  Plane,
  Rule,
  importAggregation,
  transformFromData,
  transformToData,
} from '../index.js';
import { isExpectedError } from '../contracts/results.js';
import minimal from './fixtures/minimal-part.json';
import { clone, expectNumeric, thrown, translation } from './helpers/data.js';
import { boxPart, corpusRules } from './helpers/parts.js';
import { boxAssembly, chain } from './helpers/aggregations.js';
import rulesCorpus from './fixtures/gh-rules-cases.json';

/** A Part record with one box mesh, a box collider and one connection at the origin. */
function boxRecord() {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3));
  const part = new Part('A', mesh, [], new Collider([mesh.clone()]), [], 1, 0);
  const data = part.toData();
  const plane = new Plane(
    new THREE.Vector3(),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 1)
  );
  data.connections = [new Connection(plane, 'any', 'A', 0).toData()];
  return data;
}

describe('transformToData and transformFromData', () => {
  it('round-trips all sixteen matrix components', () => {
    const matrix = new THREE.Matrix4().set(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
    expect(transformFromData(transformToData(matrix)).elements).toEqual(matrix.elements);
  });

  it('rejects a non-finite component with its key as path', () => {
    const data = transformToData(new THREE.Matrix4());
    expect(thrown(() => transformFromData({ ...data, M12: 'x' }))).toMatchObject({
      name: 'ModelError',
      code: 'invalid_transform',
      path: 'M12',
    });
  });

  it('reads whole numeric strings but rejects partial tokens and non-numeric values', () => {
    const data = transformToData(new THREE.Matrix4());
    const strings = { ...data, M03: '1', M13: '-0.5', M23: '2e-3', M00: '+1.' };
    expect(transformFromData(strings).elements.slice(12, 15)).toEqual([1, -0.5, 0.002]);
    for (const value of ['1abc', '', ' 1', '0x10', 'Infinity', null, true, [], [1], undefined])
      expect(thrown(() => transformFromData({ ...data, M03: value }))).toMatchObject({
        code: 'invalid_transform',
        path: 'M03',
      });
  });
});

describe('Model record readers', () => {
  it('reads Rule endpoints and keeps unknown Rule keys first', () => {
    const raw = { vendor: 'rule', part1: 'A', conn1: 0, part2: 'B', conn2: 1, active: true };
    const rule = Rule.fromData(raw);
    expect(rule).toBeInstanceOf(Rule);
    expect(rule).toMatchObject({
      partA: 'A',
      connectionA: 0,
      partB: 'B',
      connectionB: 1,
      active: true,
    });
    expect(rule.toData()).toEqual(raw);
    expect(Object.keys(rule.toData())[0]).toBe('vendor');
  });

  it('keeps unknown Connection and Collider keys through copy and transform, written first', () => {
    const data = boxRecord();
    data.connections[0].vendor = { connection: [1] };
    data.collider.vendor = { collider: [2] };
    data.collider.connections = [{ ...data.connections[0] }];
    const part = Part.fromData(clone(data));
    for (const copy of [part, part.copy(), part.transform(new THREE.Matrix4())]) {
      const written = copy.toData();
      expect(Object.keys(written.connections[0])[0]).toBe('vendor');
      expect(written.connections[0].vendor).toEqual(data.connections[0].vendor);
      expect(Object.keys(written.collider)[0]).toBe('vendor');
      expect(written.collider.vendor).toEqual(data.collider.vendor);
    }
    expect(part.collider.transform(new THREE.Matrix4(), true).toData().vendor).toEqual(
      data.collider.vendor
    );
  });

  it('keeps text Part IDs, children and active connections', () => {
    const part = boxPart('A');
    part.id = 'root-node';
    part.children = ['child-node'];
    part.activeConnections = [1];
    const restored = Part.fromData(part.toData());
    expect(restored.id).toBe('root-node');
    expect(restored.children).toEqual(['child-node']);
    expect(restored.activeConnections).toEqual([1]);
  });

  it('returns an independent valid_connections list', () => {
    const collider = new Collider([new THREE.Mesh(new THREE.BoxGeometry())], true, false, [], [0]);
    collider.toData().valid_connections.push(5);
    expect(collider.validConnections).toEqual([0]);
  });

  it('keeps null Connection IDs, reads whole integer strings and rejects partial tokens', () => {
    const data = boxRecord().connections[0];
    expect(Connection.fromData({ ...data, id: null }).id).toBeNull();
    expect(Connection.fromData({ ...data, id: '3' }).id).toBe(3);
    expect(thrown(() => Connection.fromData({ ...data, id: '1.5' }))).toMatchObject({
      name: 'ModelError',
      path: 'id',
    });
    expect(() =>
      Rule.fromData({ part1: 'A', conn1: '0-invalid', part2: 'B', conn2: 1, active: true })
    ).toThrow(/integer conn1/);
  });

  it('rejects malformed Collider indices, containers and flags with a path', () => {
    const collider = { ...boxRecord().collider, valid_connections: ['0x1'] };
    expect(thrown(() => Collider.fromData(collider))).toMatchObject({
      path: 'valid_connections[0]',
    });
    expect(thrown(() => Collider.fromData({ ...collider, valid_connections: {} }))).toMatchObject({
      code: 'invalid_collider',
      path: 'valid_connections',
    });
    expect(thrown(() => Collider.fromData({ ...boxRecord().collider, multiple: 1 }))).toMatchObject(
      {
        code: 'invalid_flag',
        path: 'multiple',
      }
    );
  });

  it('names the nested field of a malformed Part record', () => {
    const data = boxRecord();
    data.connections[0].plane.xaxis = [NaN, 0, 0];
    expect(thrown(() => Part.fromData(data))).toMatchObject({
      name: 'ModelError',
      code: 'invalid_plane',
      path: 'connections[0].plane.xaxis',
    });
    const mesh = boxRecord();
    mesh.collider.geometry[0].faces[0] = [0, 1];
    expect(thrown(() => Part.fromData(mesh))).toMatchObject({
      code: 'invalid_face',
      path: 'collider.geometry[0].faces[0]',
    });
    const connections = { ...boxRecord(), connections: null };
    expect(thrown(() => Part.fromData(connections))).toMatchObject({ code: 'invalid_connections' });
    expect(thrown(() => new Attribute('bad', {}, false))).toMatchObject({ name: 'ModelError' });
  });

  it('reads a numeric or whole numeric-string dim and rejects other values', () => {
    expect(Part.fromData({ ...boxRecord(), dim: '2.5' }).dim).toBe(2.5);
    for (const dim of ['1abc', '', null, true, [3]])
      expect(thrown(() => Part.fromData({ ...boxRecord(), dim }))).toMatchObject({
        code: 'invalid_extent',
        path: 'dim',
      });
  });

  it('throws instead of fabricating geometry or a collider that no base Part provides', () => {
    const light = boxRecord();
    delete light.geometry;
    expect(thrown(() => Part.fromData(light))).toMatchObject({
      code: 'missing_base',
      path: 'geometry',
    });
    const noCollider = boxRecord();
    delete noCollider.collider;
    expect(thrown(() => Part.fromData(noCollider))).toMatchObject({
      code: 'missing_base',
      path: 'collider',
    });
    expect(Part.fromData(noCollider, Part.fromData(boxRecord())).collider.geometry).toHaveLength(1);
  });

  it('writes geometry with the collider and the attributes under separate GH flags', () => {
    const part = Part.fromData({
      ...boxRecord(),
      attributes: [{ class_type: 'Attribute', name: 'label', values: [], transformable: false }],
    });
    const keys = (data) => ['geometry', 'collider', 'attributes'].filter((key) => key in data);
    expect(keys(part.toData())).toEqual(['geometry', 'collider', 'attributes']);
    expect(keys(part.toData(false))).toEqual(['attributes']);
    expect(keys(part.toData(true, false))).toEqual(['geometry', 'collider']);
    expect(keys(part.toData(false, false))).toEqual([]);
  });

  it('keeps X/Y connection planes and derives the right-handed Z axis on export', () => {
    const serialized = boxAssembly().toData();
    const plane = serialized.parts[0].connections[0].plane;
    serialized.parts[0].connections[0].plane = {
      origin: plane.origin,
      xaxis: plane.xaxis,
      yaxis: plane.yaxis,
    };
    const written = Aggregation.fromData(serialized).toData().parts[0].connections[0].plane;
    const zAxis = new THREE.Vector3()
      .fromArray(plane.xaxis)
      .cross(new THREE.Vector3().fromArray(plane.yaxis))
      .normalize();
    written.yaxis.forEach((value, i) => expect(value).toBeCloseTo(plane.yaxis[i], 10));
    written.zaxis.forEach((value, i) => expect(value).toBeCloseTo(zAxis.getComponent(i), 10));
  });
});

describe('Aggregation records', () => {
  it('round-trips a definition without placed Parts', () => {
    const aggregation = boxAssembly();
    const serialized = aggregation.toData();
    expect(serialized).toMatchObject({
      object_type: 'Aggregation',
      include_aggr_geo: true,
      aggregated_parts: {},
      aggregated_parts_sequence: [],
    });
    const restored = Aggregation.fromData(serialized);
    expect(restored.name).toBe(aggregation.name);
    expect(Object.keys(restored.parts)).toEqual(Object.keys(aggregation.parts));
    expect(restored.rules).toHaveLength(aggregation.rules.length);
    expect(restored.randomSeed).toBe(aggregation.randomSeed);
  });

  it('reads a definition record without placed Parts or a graph', () => {
    const aggregation = Aggregation.fromData({
      name: 'direct',
      parts: [boxPart('A').toData()],
      rules: [new Rule('A', 0, 'A', 0).toData()],
      rnd_seed: 7,
      global_constraints: [],
      catalog: null,
    });
    expect(aggregation).toBeInstanceOf(Aggregation);
    expect(aggregation.name).toBe('direct');
    expect(Object.keys(aggregation.parts)).toEqual(['A']);
    expect(aggregation.getParts()).toEqual([]);
  });

  it.each([true, false])(
    'round-trips placed Parts with hierarchy, occupancy and transforms (Full=%s)',
    (includeGeometry) => {
      const aggregation = chain(boxAssembly(), 2);
      const serialized = aggregation.toData(includeGeometry);
      const before = clone(serialized);
      expect(serialized.include_aggr_geo).toBe(includeGeometry);
      expect(serialized.parts[0]).toHaveProperty('geometry');
      expect(serialized.parts[0]).toHaveProperty('collider');
      for (const id of ['0', '1']) {
        expect('geometry' in serialized.aggregated_parts[id]).toBe(includeGeometry);
        expect('collider' in serialized.aggregated_parts[id]).toBe(includeGeometry);
      }
      const restored = Aggregation.fromData(serialized);
      const [root, child] = restored.aggregatedParts;
      expect(restored.aggregatedParts.map((part) => part.id)).toEqual([0, 1]);
      expect(root).toMatchObject({ children: [1], activeConnections: [0] });
      expect(child).toMatchObject({
        parent: 0,
        connOnParent: 1,
        connToParent: 0,
        activeConnections: [1],
      });
      expect(child.geo).toBeInstanceOf(THREE.Mesh);
      expect(child.collider).toBeInstanceOf(Collider);
      const reserialized = restored.toData(includeGeometry);
      expect(reserialized).toEqual(serialized);
      expect(reserialized.aggregated_parts['1'].transform).toEqual(
        serialized.aggregated_parts['1'].transform
      );
      expect(serialized).toEqual(before);
    }
  );
});

describe('Placed Part geometry records', () => {
  const placedVertices = [
    [10, 20, 30],
    [10, 21, 30],
    [9, 20, 30],
  ];
  const attributes = [
    {
      class_type: 'Attribute',
      name: 'test.metadata',
      values: [{ type: 'Dictionary', value: { label: 'triangle' }, valid: true }],
      transformable: false,
    },
  ];
  const quarterTurn = () =>
    new THREE.Matrix4().set(0, -1, 0, 10, 1, 0, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1);

  function placedTriangle() {
    const input = clone(minimal);
    input.attributes = clone(attributes);
    const base = Part.fromData(input);
    const placed = base.transform(quarterTurn());
    placed.id = 0;
    const aggregation = new Aggregation('placed-triangle', [base], [], 42);
    aggregation.aggregatedParts = [placed];
    return { input, base, placed, aggregation };
  }
  function expectVertices(actual, expected = placedVertices) {
    expect(actual).toHaveLength(expected.length);
    actual.forEach((vertex, i) =>
      vertex.forEach((value, axis) => expect(value).toBeCloseTo(expected[i][axis], 6))
    );
  }
  function expectPlacedData(data) {
    expectVertices(data.geometry.vertices);
    expectVertices(data.collider.geometry[0].vertices);
    expect(data.geometry.faces).toEqual(minimal.geometry.faces);
    expect(data.collider.geometry[0].faces).toEqual(minimal.geometry.faces);
    expect(data.connections[0]).toMatchObject({
      id: 0,
      part: 'A',
      type: 'default',
      plane: { origin: [10, 20, 30], xaxis: [0, 1, 0], yaxis: [-1, 0, 0] },
    });
    expect(data.attributes).toEqual(attributes);
    expect(data.transform).toEqual(transformToData(quarterTurn()));
  }
  function worldVertices(mesh) {
    mesh.updateMatrixWorld(true);
    const positions = mesh.geometry.getAttribute('position');
    return Array.from({ length: positions.count }, (_, i) =>
      new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).toArray()
    );
  }
  const geometryState = (mesh) => ({
    positions: Array.from(mesh.geometry.getAttribute('position').array),
    matrix: mesh.matrix.toArray(),
    matrixWorld: mesh.matrixWorld.toArray(),
  });

  it('exports placed Part and Collider coordinates without changing shared geometry', () => {
    const { input, base, placed } = placedTriangle();
    const inputBefore = clone(input);
    const meshes = [base.geo, ...base.collider.geometry, placed.geo, ...placed.collider.geometry];
    const meshesBefore = meshes.map(geometryState);
    const data = placed.toData();
    expectPlacedData(data);
    expect(placed.toData()).toEqual(data);
    expect(meshes.map(geometryState)).toEqual(meshesBefore);
    expect(input).toEqual(inputBefore);
    expectVertices(base.toData().geometry.vertices, minimal.geometry.vertices);
    expectVertices(base.toData().collider.geometry[0].vertices, minimal.geometry.vertices);
  });

  it.each([true, false])(
    'keeps placed world coordinates through Aggregation export (Full=%s)',
    (includeGeometry) => {
      const { aggregation } = placedTriangle();
      const data = aggregation.toData(includeGeometry);
      const before = clone(data);
      if (includeGeometry) expectPlacedData(data.aggregated_parts['0']);
      const restored = Aggregation.fromData(data);
      const part = restored.aggregatedParts[0];
      expectVertices(worldVertices(part.geo));
      expectVertices(worldVertices(part.collider.geometry[0]));
      expectPlacedData(restored.toData().aggregated_parts['0']);
      expect(restored.toData(false)).toEqual(aggregation.toData(false));
      expect(data).toEqual(before);
    }
  );

  it('keeps the placement from a Light import through a Full export and second import', () => {
    const { aggregation } = placedTriangle();
    const light = aggregation.toData(false);
    const full = Aggregation.fromData(light).toData();
    expectPlacedData(full.aggregated_parts['0']);
    const restored = Aggregation.fromData(full);
    expectVertices(worldVertices(restored.aggregatedParts[0].geo));
    expectVertices(worldVertices(restored.aggregatedParts[0].collider.geometry[0]));
    expect(restored.toData()).toEqual(full);
    expect(restored.toData(false)).toEqual(light);
  });

  it('rebuilds a Light collider with the base collider connections and valid indices', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
    const source = boxPart('A');
    const variants = new Collider(
      [mesh.clone(), mesh.clone()],
      true,
      false,
      source.connections.map((connection) => connection.copy()),
      [1, 0]
    );
    const base = new Part('A', mesh, source.connections, variants);
    const assembly = chain(boxAssembly({ parts: [base] }), 2);
    const light = JSON.parse(JSON.stringify(assembly.toData(false)));
    const placed = Aggregation.fromData(light).getParts()[1];
    // GH Part.from_data: transform(trans, transform_connections=True, maintain_valid=True).
    expect(placed.collider.validConnections).toEqual([1, 0]);
    expect(placed.collider.setConnections).toBe(true);
    placed.collider.connections.forEach((connection, index) =>
      expectNumeric(
        connection.plane.origin.toArray(),
        placed.connections[index].plane.origin.toArray()
      )
    );
    expect(placed.collider.connections[1].plane.origin.x).toBeCloseTo(3);
  });

  it('does not apply the Part transform again to already placed inline geometry', () => {
    const inline = clone(minimal);
    inline.id = 0;
    inline.transform = transformToData(quarterTurn());
    inline.geometry.vertices = clone(placedVertices);
    inline.collider.geometry[0].vertices = clone(placedVertices);
    inline.connections[0].plane = { origin: [10, 20, 30], xaxis: [0, 1, 0], yaxis: [-1, 0, 0] };
    inline.attributes = clone(attributes);
    const before = clone(inline);
    const part = Part.fromData(inline);
    expectPlacedData(part.toData());
    expectPlacedData(Part.fromData(part.toData()).toData());
    expect(inline).toEqual(before);
  });
});

describe('Posed base Part records', () => {
  const poses = [
    translation(10, 0, 0),
    translation(7, -3, 2).multiply(new THREE.Matrix4().makeRotationZ(0.6)),
  ];
  const expectClose = (actual, expected) => expectNumeric(actual, expected, 5e-5);

  /** Corpus base Parts moved off the origin, with a moving and a static attribute. */
  function posedBases(pose, isAdvanced = false) {
    return rulesCorpus.parts.map((raw, i) => {
      const source = Part.fromData(clone(raw));
      source.attributes = [
        {
          class_type: 'Attribute',
          name: 'anchor',
          transformable: true,
          values: [{ type: 'Point', valid: true, value: [0, 0, 0], vendor: 'keep' }],
        },
        {
          class_type: 'Attribute',
          name: 'static',
          transformable: false,
          values: [],
          vendor: { keep: ['static'] },
        },
      ].map(Attribute.fromData);
      // A kept AdvancedPart record: its additional collider follows each placement.
      const part = isAdvanced
        ? Part.fromData({
            ...source.toData(),
            class_type: 'AdvancedPart',
            add_collider: new Collider(
              [source.geo],
              true,
              true,
              [source.connections[0].copy()],
              [0]
            ).toData(),
            adjacency_const: [],
            sub_parts: [],
          })
        : source;
      return part.transform(
        i ? pose.clone().multiply(new THREE.Matrix4().makeRotationX(0.4)) : pose
      );
    });
  }
  function posedAssembly(pose, isAdvanced = false) {
    const aggregation = new Aggregation(
      'posed-bases',
      posedBases(pose, isAdvanced),
      corpusRules(),
      42
    );
    aggregation.collisionCheck = false;
    expect(aggregation.placeFirstPart('A').value).not.toBeNull();
    expect(aggregation.placePartAtConnection(0, 0, 'B', 1).value).not.toBeNull();
    return aggregation;
  }
  function expectSameState(actual, expected) {
    expectClose(actual.toData(), expected.toData());
    actual
      .getParts()
      .forEach((part, i) =>
        expectClose(part.center.toArray(), expected.getParts()[i].center.toArray())
      );
  }

  const cases = [0, 1].flatMap((pose) =>
    [false, true].flatMap((advanced) => [false, true].map((full) => [pose, advanced, full]))
  );
  it.each(cases)(
    'pose %i (AdvancedPart=%s, Full=%s): survives repeated imports and continues identically',
    (poseId, isAdvanced, full) => {
      const source = posedAssembly(poses[poseId], isAdvanced);
      const basesBefore = source.getBaseParts().map((part) => part.toData());
      let restored = source;
      for (let cycle = 0; cycle < 3; cycle++) {
        const raw = restored.toData(full);
        const before = clone(raw);
        const imported = importAggregation({ format: 'core', data: raw });
        expect(imported.diagnostics).toEqual([]);
        restored = imported.value;
        expectSameState(restored, source);
        expect(raw).toEqual(before);
      }
      // Reconstructed geometry must give the same collision and preview decisions.
      source.collisionCheck = restored.collisionCheck = true;
      const options = (aggregation) =>
        aggregation.getValidPlacementsForPart('B').map((placement) => ({
          parentPartId: placement.parentPartId,
          connectionId: placement.connectionId,
          connectionBId: placement.connectionBId,
          data: placement.transformedPart.toData(),
        }));
      expectClose(options(restored), options(source));
      source.collisionCheck = restored.collisionCheck = false;
      expect(source.placePartAtConnection(1, 0, 'B', 1).value).not.toBeNull();
      expect(restored.placePartAtConnection(1, 0, 'B', 1).value).not.toBeNull();
      expectSameState(restored, source);
      expect(source.getBaseParts().map((part) => part.toData())).toEqual(basesBefore);
      expect(restored.getParts()[0].geo.geometry).not.toBe(restored.parts.A.geo.geometry);
    }
  );

  it('rebuilds only omitted fields relative to the base; an explicit empty list stays empty', () => {
    const base = posedBases(poses[1])[0];
    const placed = base.transform(translation(-2, 4, 1));
    const raw = placed.toData(false, false);
    const baseBefore = base.toData();
    const before = clone(raw);
    const recovered = Part.fromData(raw, base);
    expectClose(recovered.toData(), placed.toData());
    expectClose(recovered.center.toArray(), placed.center.toArray());
    expect(recovered.geo.geometry).not.toBe(base.geo.geometry);
    raw.attributes = [];
    expect(Part.fromData(raw, base).attributes).toEqual([]);
    expect(base.toData()).toEqual(baseBefore);
    delete raw.attributes;
    expect(raw).toEqual(before);
  });

  it('reports a singular base transform only when a Light record needs its inverse', () => {
    const aggregation = posedAssembly(poses[0]);
    const light = aggregation.toData(false);
    const full = aggregation.toData();
    light.parts[0].transform.M00 = full.parts[0].transform.M00 = 0;
    expect(importAggregation({ format: 'core', data: light })).toMatchObject({
      value: null,
      diagnostics: [{ code: 'import_failed' }],
    });
    expect(importAggregation({ format: 'core', data: full }).value).not.toBeNull();
    const base = aggregation.parts.A.copy();
    base.transformation.elements[0] = 0;
    const error = thrown(() => Part.fromData(aggregation.getParts()[0].toData(false, false), base));
    expect(isExpectedError(error)).toBe(true);
  });
});
