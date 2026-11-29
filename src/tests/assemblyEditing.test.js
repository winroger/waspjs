/** WaspJS tests — atomic assembly edits: detached Parts, fragments and component moves. */
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Matrix4, Mesh, Vector3 } from 'three';
import { Aggregation, Attribute, Collider, Part } from '../index.js';
import { thrown, translation } from './helpers/data.js';
import { boxPart } from './helpers/parts.js';
import {
  assemblyState,
  boxAssembly,
  chain,
  expectRoundtrip,
  remapPartIds,
} from './helpers/aggregations.js';

/** A kept AdvancedPart record whose additional collider box sits at (0, 3, 0) in base coordinates. */
function advancedBox(name = 'A', length = 2) {
  const extra = new Mesh(new BoxGeometry(0.25, 0.25, 0.25));
  extra.position.set(0, 3, 0);
  return Part.fromData({
    ...boxPart(name, { length }).toData(),
    class_type: 'AdvancedPart',
    add_collider: new Collider([extra]).toData(),
    adjacency_const: [],
    sub_parts: [],
    vendor: { keep: true },
  });
}

const centroid = (vertices) =>
  vertices
    .reduce((sum, vertex) => sum.add(new Vector3(...vertex)), new Vector3())
    .divideScalar(vertices.length);

describe('Aggregation topology edits', () => {
  it('edits and queries a 1,000-Part chain with indexed lookups', () => {
    const assembly = chain(boxAssembly(), 1000);
    const start = Date.now();
    expect(assembly.getComponentIds(999)).toHaveLength(1000);
    expect(assembly.disconnectPart(500).value.id).toBe(500);
    expect(assembly.getBranchIds(500)).toHaveLength(500);
    const ids = assembly.getParts().map((part) => part.id);
    expect(assembly.transformComponents(ids, translation(0, 0, 5)).value).toHaveLength(1000);
    expect(assembly.getValidPlacementsForPart('A')).toHaveLength(8);
    // Generous bound: quadratic lookups took several hundred milliseconds here.
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('reports a cyclic parent chain of directly assigned Parts as cyclic_hierarchy', () => {
    const assembly = chain(boxAssembly(), 3);
    assembly.getParts()[0].parent = 2;
    expect(thrown(() => assembly.getComponentIds(2))).toMatchObject({
      name: 'ModelError',
      code: 'cyclic_hierarchy',
      message: 'Cyclic assembly',
    });
  });

  it('places detached roots at cumulative poses with transformed bases and independent meshes', () => {
    const base = boxPart().transform(translation(10));
    const assembly = boxAssembly({ parts: [base] });
    expect(assembly.placeDetachedPart('A').value.transformation.elements[12]).toBe(10);
    const added = assembly.placeDetachedPart('A', translation(30)).value;
    expect(added.geo.position.x).toBeCloseTo(30);
    expect(added.connections[0].plane.origin.x).toBe(29);
    expect(base.connections[0].plane.origin.x).toBe(9);
    expect(added.geo.geometry).not.toBe(base.geo.geometry);
    expectRoundtrip(assembly);
  });

  it('disconnects one edge, keeping both sides, their poses and stable IDs', () => {
    const assembly = chain(boxAssembly());
    const poses = assembly.getParts().map((part) => part.transformation.elements.slice());
    expect(assembly.disconnectPart(1).value.parent).toBeNull();
    expect(assembly.getComponentIds(0)).toEqual([0]);
    expect(assembly.getComponentIds(2)).toEqual([1, 2]);
    expect(assembly.getBranchIds(1)).toEqual([1, 2]);
    expect(assembly.getParts().map((part) => part.transformation.elements)).toEqual(poses);
    expect(assembly.getParts()[0].activeConnections).toContain(1);
    expect(assembly.getParts()[1].activeConnections).toContain(0);
    expectRoundtrip(assembly);
  });

  it('removes a single junction Part, unlike subtree removal', () => {
    const assembly = chain(boxAssembly());
    expect(assembly.removePartOnly(1).value.id).toBe(1);
    expect(assembly.getParts().map((part) => [part.id, part.parent])).toEqual([
      [0, null],
      [2, null],
    ]);
    expectRoundtrip(assembly);
    const subtree = chain(boxAssembly());
    expect(subtree.removePartFromAggregation(1).value.map((part) => part.id)).toEqual([1, 2]);
  });

  it('rejects invalid edits without changing geometry or ID allocation', () => {
    const assembly = chain(boxAssembly());
    assembly.collisionCheck = true;
    const before = assemblyState(assembly);
    expect(assembly.disconnectPart(0).value).toBeNull();
    expect(assembly.removePartOnly('missing').value).toBeNull();
    expect(assembly.placeDetachedPart('A').value).toBeNull();
    expect(assembly.transformComponents([0], new Matrix4().makeScale(2, 2, 2)).value).toBeNull();
    expect(assembly.transformComponents([0], {}).diagnostics[0].code).toBe('invalid_transform');
    expect(assemblyState(assembly)).toEqual(before);
  });

  it('rejects disconnection with extra contact edges instead of dropping graph state', () => {
    const assembly = chain(boxAssembly());
    assembly.graph.addEdge(2, 0, 1, 0);
    const before = assemblyState(assembly);
    expect(assembly.disconnectPart(1).diagnostics[0].code).toBe('unsupported_graph');
    expect(assemblyState(assembly)).toEqual(before);
  });

  it('edits imported text and noncontiguous numeric IDs', () => {
    const ids = ['root', 42, 'tip'];
    const assembly = Aggregation.fromData(remapPartIds(chain(boxAssembly()).toData(), ids));
    expect(assembly.getComponentIds('tip')).toEqual(ids);
    expect(assembly.disconnectPart(42).value.id).toBe(42);
    expect(assembly.getComponentIds('tip')).toEqual([42, 'tip']);
    expectRoundtrip(assembly);
  });

  it('checks detached placements for collisions and ID exhaustion atomically', () => {
    const assembly = boxAssembly();
    assembly.placeFirstPart('A');
    assembly.collisionCheck = true;
    const before = assemblyState(assembly);
    expect(assembly.placeDetachedPart('A').diagnostics[0].code).toBe('collision');
    expect(assemblyState(assembly)).toEqual(before);
    assembly._nextId = Number.MAX_SAFE_INTEGER;
    const last = assembly.placeDetachedPart('A', translation(20)).value;
    expect(last.id).toBe(Number.MAX_SAFE_INTEGER);
    const exhausted = assemblyState(assembly);
    const result = assembly.placeDetachedPart('A', translation(30));
    expect(result.diagnostics[0].code).toBe('id_exhausted');
    expect(assemblyState(assembly)).toEqual(exhausted);
  });
});

describe('Aggregation fragments', () => {
  it('copies exactly the selected Parts, keeping internal joints and releasing boundaries', () => {
    const assembly = chain(boxAssembly(), 11);
    const captured = assembly.extractFragment([3, 4]).value;
    expect(captured.parts.map((part) => part.id)).toEqual([3, 4]);
    expect(captured.parts[0].parent).toBeNull();
    expect(captured.parts[0].activeConnections).toContain(0);
    expect(captured.parts[1].children).toEqual([]);
    expect(captured.parts[1].activeConnections).toContain(1);
    const result = assembly.insertFragment(captured, translation(0, 10)).value;
    expect([...result.idMap]).toEqual([
      [3, 11],
      [4, 12],
    ]);
    expect(result.parts.map((part) => part.parent)).toEqual([null, 11]);
    expect(assembly.getComponentIds(11)).toEqual([11, 12]);
    expect(assembly.getParts()).toHaveLength(13);
    expectRoundtrip(assembly);
  });

  it('captures disconnected selections independently of later edits and repeated inserts', () => {
    const assembly = chain(boxAssembly());
    const fragment = assembly.extractFragment([0, 2]).value;
    assembly.removePartFromAggregation(0);
    const once = assembly.insertFragment(fragment).value.parts;
    const twice = assembly.insertFragment(fragment, translation(0, 20)).value.parts;
    expect(once.map((part) => part.parent)).toEqual([null, null]);
    once[0].attributes[0].values[0].value.label = 'changed';
    once[0].geo.geometry.attributes.position.setX(0, 100);
    expect(twice[0].attributes[0].values[0].value.label).toBe('owned');
    expect(fragment.parts[0].attributes[0].values[0].value.label).toBe('owned');
    expect(twice[0].geo.geometry.attributes.position.getX(0)).not.toBe(100);
    expectRoundtrip(assembly);
  });

  it('rejects foreign fragments, incompatible definitions and ID exhaustion atomically', () => {
    const assembly = chain(boxAssembly());
    const fragment = assembly.extractFragment([0, 1]).value;
    let before = assemblyState(assembly);
    expect(assembly.insertFragment({ parts: fragment.parts }).value).toBeNull();
    expect(assemblyState(assembly)).toEqual(before);
    const other = boxAssembly({ parts: [boxPart('A', { length: 3 })] });
    expect(other.insertFragment(fragment).diagnostics[0].code).toBe('incompatible_definition');
    const full = boxAssembly();
    full._nextId = Number.MAX_SAFE_INTEGER;
    before = assemblyState(full);
    expect(full.insertFragment(fragment).diagnostics[0].code).toBe('id_exhausted');
    expect(assemblyState(full)).toEqual(before);
  });

  it('reports a placed Part without a base definition', () => {
    const data = chain(boxAssembly()).toData();
    data.parts = data.parts.filter((part) => part.name !== 'A');
    const assembly = Aggregation.fromData(data);
    const before = assemblyState(assembly);
    expect(assembly.extractFragment([0, 1])).toEqual({
      value: null,
      diagnostics: [
        expect.objectContaining({ severity: 'error', code: 'missing_base', path: 'partIds' }),
      ],
    });
    expect(assemblyState(assembly)).toEqual(before);
  });
});

describe('Aggregation component moves and attachment', () => {
  it('moves a component once for repeated member IDs and keeps custom active Rules', () => {
    const assembly = chain(boxAssembly());
    const other = assembly.placeDetachedPart('B', translation(50)).value;
    assembly.getParts()[0].connections[0].activeRules = [0];
    const moved = assembly.transformComponents([0, 1, 2, 1], translation(10)).value;
    expect(moved.map((part) => part.transformation.elements[12])).toEqual([10, 12, 14]);
    expect(assembly.getParts()[3]).toBe(other);
    expect(assembly.getParts()[0].connections[0].activeRules).toEqual([0]);
    expectRoundtrip(assembly);
  });

  it('attaches a component through a non-root member, reversing path edges and keeping IDs', () => {
    const assembly = chain(boxAssembly());
    const parent = assembly.placeDetachedPart('B', translation(20)).value;
    const nextId = assembly._nextId;
    expect(assembly.attachComponent(2, 1, parent.id, 0).diagnostics).toEqual([]);
    expect(assembly.getParts().map((part) => part.parent)).toEqual([1, 2, parent.id, null]);
    expect(assembly._nextId).toBe(nextId);
    expectRoundtrip(assembly);
  });

  it('rejects cycles, unavailable targets and missing reverse Rules without partial edits', () => {
    const assembly = chain(boxAssembly());
    assembly.placeDetachedPart('B', translation(20));
    assembly.getParts()[2].connections[0].activeRules = [];
    const before = assemblyState(assembly);
    expect(assembly.attachComponent(2, 1, 3, 0).diagnostics[0].code).toBe('missing_reverse_rule');
    expect(assembly.attachComponent(0, 0, 2, 1).diagnostics[0].code).toBe('cycle');
    expect(assembly.attachComponent(0, 1, 3, 0).value).toBeNull();
    expect(assemblyState(assembly)).toEqual(before);
  });
});

describe('Aggregation edits of kept GH records', () => {
  it('moves and copies AdvancedPart records with their additional collider', () => {
    const assembly = chain(boxAssembly({ parts: [advancedBox('A'), advancedBox('B', 4)] }));
    expect(assembly.transformComponents([0, 1], translation(3)).value).not.toBeNull();
    const fragment = assembly.extractFragment([1, 2]).value;
    expect(assembly.insertFragment(fragment, translation(0, 20)).value).not.toBeNull();
    for (const part of assembly.getParts()) {
      const data = part.toData(false, false);
      expect(data).toMatchObject({ class_type: 'AdvancedPart', vendor: { keep: true } });
      const expected = new Vector3(0, 3, 0).applyMatrix4(part.transformation);
      const vertices = data.add_collider.geometry[0].vertices;
      expect(centroid(vertices).distanceTo(expected)).toBeLessThan(1e-5);
    }
    expectRoundtrip(assembly);
  });

  it('moves SmartAttribute values but keeps their slot frames and masks', () => {
    const assembly = chain(boxAssembly());
    const smart = {
      class_type: 'SmartAttribute',
      name: 'smart',
      values: [{ type: 'Point', value: [2, 1, 0], valid: true }],
      transformable: true,
      connections: [assembly.parts.A.connections[0].toData()],
      conn_mask: [1],
    };
    assembly.getParts()[1].attributes = [Attribute.fromData(smart)];
    expect(assembly.transformComponents([1], translation(5)).value).not.toBeNull();
    const moved = assembly.getParts()[1].attributes[0].toData();
    expect(moved).toEqual({
      ...smart,
      values: [{ ...smart.values[0], value: moved.values[0].value }],
    });
    expect(new Vector3(...moved.values[0].value).distanceTo(new Vector3(7, 1, 0))).toBeLessThan(
      1e-6
    );
    expectRoundtrip(assembly);
  });
});
