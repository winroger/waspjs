import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { meshToData, meshFromData } from '../core/transport/meshData.js';
import { transformToData, transformFromData } from '../core/transport/matrixData.js';
import { Rule } from '../core/rule.js';
import { Part } from '../core/part.js';
import { Attribute } from '../core/attributes.js';
import { Plane } from '../core/plane.js';
import { Connection } from '../core/connection.js';
import { Collider } from '../core/collider.js';
import { Aggregation } from '../core/aggregation.js';
function makeBoxMesh() {
  const geometry = new THREE.BoxGeometry(1, 2, 3);
  const material = new THREE.MeshStandardMaterial();
  return new THREE.Mesh(geometry, material);
}
const partAttributes = [
  {
    class_type: 'Attribute',
    name: 'beam',
    values: [
      {
        type: 'Dictionary',
        valid: true,
        value: { label: 'beam', details: { sizes: [1, null, true, { depth: 2 }] } },
      },
    ],
    transformable: false,
  },
];
const records = (part) => part.attributes.map((attribute) => attribute.toData());
const attributes = () => partAttributes.map(Attribute.fromData);
function makeAggregationPart(name) {
  const geometry = new THREE.BoxGeometry(2, 1, 1);
  const material = new THREE.MeshStandardMaterial();
  const mesh = new THREE.Mesh(geometry, material);
  const plane0 = new Plane(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(1, 0, 0)
  );
  const plane1 = new Plane(
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-1, 0, 0)
  );
  const conn0 = new Connection(plane0, 'any', name, 0);
  const conn1 = new Connection(plane1, 'any', name, 1);
  const collider = new Collider([], false, false, [], []);
  return new Part(name, mesh, [conn0, conn1], collider, [], 1, null, null);
}
function makeAggregation(partNames = ['A']) {
  const parts = partNames.map((name) => makeAggregationPart(name));
  const rules = [];
  for (const part of parts) {
    for (const other of parts) {
      for (const conn of part.connections) {
        for (const otherConn of other.connections) {
          rules.push(new Rule(part.name, conn.id, other.name, otherConn.id));
        }
      }
    }
  }
  return new Aggregation('roundtrip', parts, rules, 42);
}
function placeChain(aggregation) {
  const firstPlacement = aggregation.placeFirstPart('A');
  expect(firstPlacement.value !== null).toBe(true);
  const firstOpen = aggregation.getOpenConnections().find((conn) => conn.connectionId === 0);
  const firstRule = firstOpen.rules.find((rule) => rule.partB === 'A' && rule.connectionB === 1);
  const secondPlacement = aggregation.placePartAtConnection(
    firstOpen.partId,
    firstOpen.connectionId,
    firstRule.partB,
    firstRule.connectionB
  );
  expect(secondPlacement.value !== null).toBe(true);
  return aggregation;
}
describe('serialization', () => {
  it('round-trips BufferGeometry via meshToData/meshFromData', () => {
    const mesh = makeBoxMesh();
    const data = meshToData(mesh);
    const restored = meshFromData(data);
    const origPositions = mesh.geometry.getAttribute('position');
    const restoredPositions = restored.geometry.getAttribute('position');
    expect(restoredPositions.count).toBe(origPositions.count);
    const origIndex = mesh.geometry.getIndex();
    const restoredIndex = restored.geometry.getIndex();
    expect(restoredIndex.count).toBe(origIndex.count);
  });
  it('round-trips matrix via transformToData/transformFromData', () => {
    const m = new THREE.Matrix4().makeRotationX(Math.PI / 4).setPosition(1, 2, 3);
    const data = transformToData(m);
    const restored = transformFromData(data);
    expect(restored.elements).toEqual(m.elements);
  });
  it('Rule.fromData returns a Rule instance', () => {
    const raw = { part1: 'A', conn1: 0, part2: 'B', conn2: 1, active: true };
    const rule = Rule.fromData(raw);
    expect(rule).toBeInstanceOf(Rule);
    expect(rule.partA).toBe('A');
    expect(rule.connectionA).toBe(0);
    expect(rule.partB).toBe('B');
    expect(rule.connectionB).toBe(1);
    expect(rule.active).toBe(true);
  });
  it('preserves string ids when deserializing parts', () => {
    const plane = new Plane(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1)
    );
    const connection = new Connection(plane, 'any', 'A', 0);
    const mesh = makeBoxMesh();
    const collider = new Collider([mesh.clone()], false, false, [], []);
    const part = new Part('A', mesh, [connection], collider, [], 1, 'root-node', null);
    part.children = ['child-node'];
    const restored = Part.fromData(part.toData());
    expect(restored.id).toBe('root-node');
    expect(restored.children).toEqual(['child-node']);
  });
  it('preserves serialized active connections when deserializing parts', () => {
    const plane = new Plane(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1)
    );
    const connectionA = new Connection(plane, 'any', 'A', 0);
    const connectionB = new Connection(plane, 'any', 'A', 1);
    const mesh = makeBoxMesh();
    const collider = new Collider([mesh.clone()], false, false, [], []);
    const part = new Part('A', mesh, [connectionA, connectionB], collider, [], 1, 0, null);
    part.activeConnections = [1];
    const restored = Part.fromData(part.toData());
    expect(restored.activeConnections).toEqual([1]);
  });
  it('deep-copies JSON attributes through construction and serialization', () => {
    const input = attributes();
    const part = new Part('A', makeBoxMesh(), [], new Collider([], false, false, [], []), input);
    input[0].values[0].value.details.sizes[3].depth = 9;
    expect(records(part)).toEqual(partAttributes);
    const data = part.toData();
    expect(data.attributes).toEqual(partAttributes);
    data.attributes[0].values[0].value.details.sizes[3].depth = 8;
    expect(records(part)).toEqual(partAttributes);
    const restored = Part.fromData(JSON.parse(JSON.stringify(part.toData())));
    expect(records(restored)).toEqual(partAttributes);
    restored.attributes[0].values[0].value.details.sizes[3].depth = 7;
    expect(records(part)).toEqual(partAttributes);
  });
  it('deep-copies JSON attributes when copying and transforming parts', () => {
    const part = new Part(
      'A',
      makeBoxMesh(),
      [],
      new Collider([], false, false, [], []),
      attributes()
    );
    const copied = part.copy();
    const transformed = part.transform(new THREE.Matrix4().makeTranslation(1, 2, 3));
    expect(records(copied)).toEqual(partAttributes);
    expect(records(transformed)).toEqual(partAttributes);
    copied.attributes[0].values[0].value.details.sizes[3].depth = 8;
    transformed.attributes[0].values[0].value.details.sizes[3].depth = 9;
    expect(records(part)).toEqual(partAttributes);
  });
  it('defaults missing attributes to an empty array for legacy part data', () => {
    const part = new Part('A', makeBoxMesh(), [], new Collider([], false, false, [], []));
    const data = part.toData();
    delete data.attributes;
    expect(part.attributes).toEqual([]);
    expect(Part.fromData(data).attributes).toEqual([]);
    expect(Part.fromData(data).toData().attributes).toEqual([]);
  });
  it('round-trips an empty aggregation definition via Aggregation.toData/fromData', () => {
    const aggregation = makeAggregation(['A']);
    const serialized = aggregation.toData();
    const restored = Aggregation.fromData(serialized);
    expect(serialized.object_type).toBe('Aggregation');
    expect(serialized.include_aggr_geo).toBe(true);
    expect(serialized.aggregated_parts).toEqual({});
    expect(serialized.aggregated_parts_sequence).toEqual([]);
    expect(restored.name).toBe(aggregation.name);
    expect(Object.keys(restored.parts)).toEqual(Object.keys(aggregation.parts));
    expect(restored.rules).toHaveLength(aggregation.rules.length);
    expect(restored.randomSeed).toBe(aggregation.randomSeed);
  });
  it('round-trips placed aggregated parts with hierarchy and open connections intact', () => {
    const aggregation = placeChain(makeAggregation(['A']));
    const serialized = aggregation.toData();
    const restored = Aggregation.fromData(serialized);
    const reserialized = restored.toData();
    expect(restored.aggregatedParts).toHaveLength(2);
    expect(restored.aggregatedParts.map((part) => part.id)).toEqual([0, 1]);
    expect(restored.aggregatedParts[0].children).toEqual([1]);
    expect(restored.aggregatedParts[1].parent).toBe(0);
    expect(restored.aggregatedParts[1].connOnParent).toBe(0);
    expect(restored.aggregatedParts[1].connToParent).toBe(1);
    expect(restored.aggregatedParts[0].activeConnections).toEqual([1]);
    expect(restored.aggregatedParts[1].activeConnections).toEqual([0]);
    expect(reserialized.aggregated_parts_sequence).toEqual([0, 1]);
    expect(reserialized.aggregated_parts['1'].transform).toEqual(
      serialized.aggregated_parts['1'].transform
    );
  });
  it('round-trips placed aggregated parts without aggregated geometry using base parts and transforms', () => {
    const aggregation = placeChain(makeAggregation(['A']));
    const serialized = aggregation.toData(false);
    const restored = Aggregation.fromData(serialized);
    const reserialized = restored.toData(false);
    expect(serialized.include_aggr_geo).toBe(false);
    expect(serialized.parts[0].geometry).toBeDefined();
    expect(serialized.parts[0].collider).toBeDefined();
    expect(serialized.aggregated_parts['0'].geometry).toBeUndefined();
    expect(serialized.aggregated_parts['0'].collider).toBeUndefined();
    expect(serialized.aggregated_parts['1'].geometry).toBeUndefined();
    expect(serialized.aggregated_parts['1'].collider).toBeUndefined();
    expect(restored.aggregatedParts).toHaveLength(2);
    expect(restored.aggregatedParts.map((part) => part.id)).toEqual([0, 1]);
    expect(restored.aggregatedParts[0].children).toEqual([1]);
    expect(restored.aggregatedParts[1].parent).toBe(0);
    expect(restored.aggregatedParts[1].connOnParent).toBe(0);
    expect(restored.aggregatedParts[1].connToParent).toBe(1);
    expect(restored.aggregatedParts[0].activeConnections).toEqual([1]);
    expect(restored.aggregatedParts[1].activeConnections).toEqual([0]);
    expect(restored.aggregatedParts[0].geo).toBeDefined();
    expect(restored.aggregatedParts[1].geo).toBeDefined();
    expect(restored.aggregatedParts[0].collider).toBeDefined();
    expect(restored.aggregatedParts[1].collider).toBeDefined();
    expect(reserialized.include_aggr_geo).toBe(false);
    expect(reserialized.aggregated_parts['1'].geometry).toBeUndefined();
    expect(reserialized.aggregated_parts['1'].collider).toBeUndefined();
    expect(reserialized.aggregated_parts['1'].transform).toEqual(
      serialized.aggregated_parts['1'].transform
    );
  });
  it.each([true, false])(
    'preserves attributes on placed parts when include_aggr_geo is %s',
    (includeGeometry) => {
      const aggregation = makeAggregation(['A']);
      aggregation.parts.A.attributes = attributes();
      placeChain(aggregation);
      aggregation.aggregatedParts[1].attributes[0].values[0].value.details.sizes[3].depth = 5;
      expect(records(aggregation.aggregatedParts[0])).toEqual(partAttributes);
      expect(records(aggregation.parts.A)).toEqual(partAttributes);
      const data = aggregation.toData(includeGeometry);
      expect(data.parts[0].attributes).toEqual(partAttributes);
      expect(data.aggregated_parts['0'].attributes).toEqual(partAttributes);
      expect(data.aggregated_parts['1'].attributes[0].values[0].value.details.sizes[3].depth).toBe(
        5
      );
      const restored = Aggregation.fromData(data);
      expect(records(restored.parts.A)).toEqual(partAttributes);
      expect(records(restored.aggregatedParts[0])).toEqual(partAttributes);
      expect(restored.aggregatedParts[1].attributes[0].values[0].value.details.sizes[3].depth).toBe(
        5
      );
      restored.aggregatedParts[1].attributes[0].values[0].value.details.sizes[3].depth = 6;
      expect(data.aggregated_parts['1'].attributes[0].values[0].value.details.sizes[3].depth).toBe(
        5
      );
    }
  );
  it('inherits base attributes for legacy Light placed parts without attributes', () => {
    const aggregation = makeAggregation(['A']);
    aggregation.parts.A.attributes = attributes();
    placeChain(aggregation);
    const data = aggregation.toData(false);
    delete data.aggregated_parts['0'].attributes;
    delete data.aggregated_parts['1'].attributes;
    const restored = Aggregation.fromData(data);
    expect(restored.aggregatedParts.map(records)).toEqual([partAttributes, partAttributes]);
    restored.aggregatedParts[0].attributes[0].values[0].value.details.sizes[3].depth = 6;
    expect(records(restored.aggregatedParts[1])).toEqual(partAttributes);
    expect(records(restored.parts.A)).toEqual(partAttributes);
  });
  it('continues assigning stable ids after re-importing an aggregation', () => {
    const aggregation = placeChain(makeAggregation(['A']));
    const restored = Aggregation.fromData(aggregation.toData());
    const open = restored
      .getOpenConnections()
      .find((conn) => conn.partId === 1 && conn.connectionId === 0);
    const rule = open.rules.find(
      (candidate) => candidate.partB === 'A' && candidate.connectionB === 1
    );
    const result = restored.placePartAtConnection(
      open.partId,
      open.connectionId,
      rule.partB,
      rule.connectionB
    );
    expect(result.value !== null).toBe(true);
    expect(result.value.id).toBe(2);
    expect(restored.aggregatedParts.map((part) => part.id)).toEqual([0, 1, 2]);
  });
  it('preserves legacy yaxis-only connection planes after import/export roundtrip', () => {
    const aggregation = makeAggregation(['A']);
    const serialized = aggregation.toData();
    const legacyPlane = serialized.parts[0].connections[0].plane;
    const expectedYaxis = [...legacyPlane.yaxis];
    const expectedXaxis = [...legacyPlane.xaxis];
    serialized.parts[0].connections[0].plane = {
      origin: [...legacyPlane.origin],
      xaxis: expectedXaxis,
      yaxis: expectedYaxis,
    };
    const restored = Aggregation.fromData(serialized);
    const reserializedPlane = restored.toData().parts[0].connections[0].plane;
    const expectedZaxis = new THREE.Vector3()
      .fromArray(expectedXaxis)
      .cross(new THREE.Vector3().fromArray(expectedYaxis))
      .normalize();
    reserializedPlane.yaxis.forEach((value, index) => {
      expect(value).toBeCloseTo(expectedYaxis[index], 10);
    });
    reserializedPlane.zaxis.forEach((value, index) => {
      expect(value).toBeCloseTo(expectedZaxis.getComponent(index), 10);
    });
  });
});
describe('model record readers', () => {
  const thrown = (read) => {
    try {
      read();
    } catch (error) {
      return error;
    }
    throw new Error('expected a ModelError');
  };
  const partRecord = () => {
    const part = new Part('A', makeBoxMesh(), [], new Collider([makeBoxMesh()]), [], 1, 0);
    const data = part.toData();
    data.connections = [
      new Connection(
        new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)),
        'any',
        'A',
        0
      ).toData(),
    ];
    return data;
  };
  it('keeps unknown Connection, Rule and Collider keys and writes them first', () => {
    const data = partRecord();
    data.connections[0].vendor = { connection: [1] };
    data.collider.vendor = { collider: [2] };
    data.collider.connections = [{ ...data.connections[0] }];
    const rule = { vendor: 'rule', part1: 'A', conn1: 0, part2: 'A', conn2: 0, active: true };
    const part = Part.fromData(globalThis.structuredClone(data));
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
    expect(Rule.fromData(rule).toData()).toEqual(rule);
    expect(Object.keys(Rule.fromData(rule).toData())[0]).toBe('vendor');
  });
  it('returns an independent valid_connections list', () => {
    const collider = new Collider([makeBoxMesh()], true, false, [], [0]);
    collider.toData().valid_connections.push(5);
    expect(collider.validConnections).toEqual([0]);
  });
  it('keeps null Connection IDs and rejects partial integer tokens with a path', () => {
    const data = partRecord().connections[0];
    expect(Connection.fromData({ ...data, id: null }).id).toBeNull();
    expect(Connection.fromData({ ...data, id: '3' }).id).toBe(3);
    expect(thrown(() => Connection.fromData({ ...data, id: '1.5' }))).toMatchObject({
      name: 'ModelError',
      path: 'id',
    });
    const collider = { ...partRecord().collider, valid_connections: ['0x1'] };
    expect(thrown(() => Collider.fromData(collider))).toMatchObject({
      path: 'valid_connections[0]',
    });
    expect(thrown(() => Collider.fromData({ ...collider, valid_connections: {} }))).toMatchObject({
      code: 'invalid_collider',
      path: 'valid_connections',
    });
    expect(
      thrown(() => Collider.fromData({ ...partRecord().collider, multiple: 1 }))
    ).toMatchObject({ code: 'invalid_flag', path: 'multiple' });
  });
  it('names the nested field of a malformed Part record', () => {
    const data = partRecord();
    data.connections[0].plane.xaxis = [NaN, 0, 0];
    expect(thrown(() => Part.fromData(data))).toMatchObject({
      name: 'ModelError',
      code: 'invalid_plane',
      path: 'connections[0].plane.xaxis',
    });
    const mesh = partRecord();
    mesh.collider.geometry[0].faces[0] = [0, 1];
    expect(thrown(() => Part.fromData(mesh))).toMatchObject({
      code: 'invalid_face',
      path: 'collider.geometry[0].faces[0]',
    });
  });
  it('throws instead of returning null or fabricating a collider when no base provides it', () => {
    const light = partRecord();
    delete light.geometry;
    expect(thrown(() => Part.fromData(light))).toMatchObject({
      code: 'missing_base',
      path: 'geometry',
    });
    const noCollider = partRecord();
    delete noCollider.collider;
    expect(thrown(() => Part.fromData(noCollider))).toMatchObject({
      code: 'missing_base',
      path: 'collider',
    });
    const base = Part.fromData(partRecord());
    expect(Part.fromData(noCollider, base).collider.geometry).toHaveLength(1);
    expect(thrown(() => Part.fromData({ ...partRecord(), connections: null }))).toMatchObject({
      code: 'invalid_connections',
    });
  });
  it('writes geometry with the collider and attributes by separate GH flags', () => {
    const part = Part.fromData({
      ...partRecord(),
      attributes: [{ class_type: 'Attribute', name: 'label', values: [], transformable: false }],
    });
    const keys = (data) => ['geometry', 'collider', 'attributes'].filter((key) => key in data);
    expect(keys(part.toData())).toEqual(['geometry', 'collider', 'attributes']);
    expect(keys(part.toData(false))).toEqual(['attributes']);
    expect(keys(part.toData(true, false))).toEqual(['geometry', 'collider']);
    expect(keys(part.toData(false, false))).toEqual([]);
  });
  it('rejects non-triangle faces, non-finite vertices and non-finite matrix components', () => {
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
      code: 'invalid_face',
      path: 'faces[0]',
    });
    expect(thrown(() => meshFromData({ ...mesh, faces: [[0, 1, 3]] }))).toMatchObject({
      code: 'invalid_face',
    });
    expect(
      thrown(() => meshFromData({ ...mesh, vertices: [[0, 0, NaN], ...mesh.vertices.slice(1)] }))
    ).toMatchObject({ code: 'invalid_vertex', path: 'vertices[0]' });
    const matrix = transformToData(new THREE.Matrix4());
    expect(thrown(() => transformFromData({ ...matrix, M12: 'x' }))).toMatchObject({
      code: 'invalid_transform',
      path: 'M12',
    });
    expect(thrown(() => new Attribute('bad', {}, false))).toMatchObject({ name: 'ModelError' });
  });
});
