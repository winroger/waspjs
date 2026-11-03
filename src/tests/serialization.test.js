import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { meshToData, meshFromData } from '../core/transport/meshData.js';
import { transformToData, transformFromData } from '../core/transport/matrixData.js';
import { Rule } from '../core/rule.js';
import { Part } from '../core/part.js';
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
    label: 'beam',
    copy: 'metadata',
    transform: 'metadata',
    details: { sizes: [1, null, true, { depth: 2 }] },
  },
  'plain text',
  0,
  false,
  null,
];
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
    const input = globalThis.structuredClone(partAttributes);
    const part = new Part('A', makeBoxMesh(), [], new Collider([], false, false, [], []), input);
    input[0].details.sizes[3].depth = 9;
    expect(part.attributes).toEqual(partAttributes);
    const data = part.toData();
    expect(data.attributes).toEqual(partAttributes);
    data.attributes[0].details.sizes[3].depth = 8;
    expect(part.attributes).toEqual(partAttributes);
    const restored = Part.fromData(JSON.parse(JSON.stringify(part.toData())));
    expect(restored.attributes).toEqual(partAttributes);
    restored.attributes[0].details.sizes[3].depth = 7;
    expect(part.attributes).toEqual(partAttributes);
  });
  it('deep-copies JSON attributes when copying and transforming parts', () => {
    const part = new Part(
      'A',
      makeBoxMesh(),
      [],
      new Collider([], false, false, [], []),
      partAttributes
    );
    const copied = part.copy();
    const transformed = part.transform(new THREE.Matrix4().makeTranslation(1, 2, 3));
    expect(copied.attributes).toEqual(partAttributes);
    expect(transformed.attributes).toEqual(partAttributes);
    copied.attributes[0].details.sizes[3].depth = 8;
    transformed.attributes[0].details.sizes[3].depth = 9;
    expect(part.attributes).toEqual(partAttributes);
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
      aggregation.parts.A.attributes = globalThis.structuredClone(partAttributes);
      placeChain(aggregation);
      aggregation.aggregatedParts[1].attributes[0].details.sizes[3].depth = 5;
      expect(aggregation.aggregatedParts[0].attributes).toEqual(partAttributes);
      expect(aggregation.parts.A.attributes).toEqual(partAttributes);
      const data = aggregation.toData(includeGeometry);
      expect(data.parts[0].attributes).toEqual(partAttributes);
      expect(data.aggregated_parts['0'].attributes).toEqual(partAttributes);
      expect(data.aggregated_parts['1'].attributes[0].details.sizes[3].depth).toBe(5);
      const restored = Aggregation.fromData(data);
      expect(restored.parts.A.attributes).toEqual(partAttributes);
      expect(restored.aggregatedParts[0].attributes).toEqual(partAttributes);
      expect(restored.aggregatedParts[1].attributes[0].details.sizes[3].depth).toBe(5);
      restored.aggregatedParts[1].attributes[0].details.sizes[3].depth = 6;
      expect(data.aggregated_parts['1'].attributes[0].details.sizes[3].depth).toBe(5);
    }
  );
  it('inherits base attributes for legacy compact placed parts without attributes', () => {
    const aggregation = makeAggregation(['A']);
    aggregation.parts.A.attributes = globalThis.structuredClone(partAttributes);
    placeChain(aggregation);
    const data = aggregation.toData(false);
    delete data.aggregated_parts['0'].attributes;
    delete data.aggregated_parts['1'].attributes;
    const restored = Aggregation.fromData(data);
    expect(restored.aggregatedParts.map((part) => part.attributes)).toEqual([
      partAttributes,
      partAttributes,
    ]);
    restored.aggregatedParts[0].attributes[0].details.sizes[3].depth = 6;
    expect(restored.aggregatedParts[1].attributes).toEqual(partAttributes);
    expect(restored.parts.A.attributes).toEqual(partAttributes);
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
  it('exports the compact placed-parts file format separately from roundtrip toData', () => {
    const aggregation = placeChain(makeAggregation(['A']));
    const serialized = aggregation.toFileData();
    expect(serialized).toEqual({
      aggregation_name: 'roundtrip',
      parts: {
        0: {
          name: 'A',
          active_connections: [1],
          parent: null,
          children: [1],
          transform: transformToData(aggregation.aggregatedParts[0].transformation),
          is_constrained: false,
        },
        1: {
          name: 'A',
          active_connections: [0],
          parent: 0,
          children: [],
          transform: transformToData(aggregation.aggregatedParts[1].transformation),
          is_constrained: false,
        },
      },
    });
    expect(serialized.parts['0'].geometry).toBeUndefined();
    expect(serialized.parts['0'].connections).toBeUndefined();
    expect(serialized.parts['0'].collider).toBeUndefined();
  });
});
