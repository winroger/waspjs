/** Kept GH records and collider reports during staged assembly edits. */
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Mesh, Vector3 } from 'three';
import { Attribute, Collider, Part } from '../index.js';
import { definition, fixture, chain, translation, state, roundtrip } from './helpers/editing.js';

// A kept AdvancedPart record whose additional collider box sits at (0, 3, 0) in base coordinates.
function advanced(name = 'A', length = 2) {
  const extra = new Mesh(new BoxGeometry(0.25, 0.25, 0.25));
  extra.position.set(0, 3, 0);
  return Part.fromData({
    ...definition(name, length).toData(),
    class_type: 'AdvancedPart',
    add_collider: new Collider([extra]).toData(),
    adjacency_const: [],
    sub_parts: [],
    vendor: { keep: true },
  });
}
function center(vertices) {
  return vertices
    .reduce((sum, v) => sum.add(new Vector3(...v)), new Vector3())
    .divideScalar(vertices.length);
}

describe('kept model records during staged edits', () => {
  it('moves and copies AdvancedPart records with their additional collider', () => {
    const a = chain(fixture({ parts: [advanced('A'), advanced('B', 4)] }));
    expect(a.transformComponents([0, 1], translation(3)).value).not.toBeNull();
    const fragment = a.extractFragment([1, 2]).value;
    expect(a.insertFragment(fragment, translation(0, 20)).value).not.toBeNull();
    for (const part of a.getParts()) {
      const data = part.toData(false, false);
      expect(data).toMatchObject({ class_type: 'AdvancedPart', vendor: { keep: true } });
      const expected = new Vector3(0, 3, 0).applyMatrix4(part.transformation);
      expect(center(data.add_collider.geometry[0].vertices).distanceTo(expected)).toBeLessThan(
        1e-5
      );
    }
    roundtrip(a);
  });
  it('keeps SmartAttribute frames and masks while moving its typed values', () => {
    const a = chain(fixture());
    const smart = {
      class_type: 'SmartAttribute',
      name: 'smart',
      values: [{ type: 'Point', value: [2, 1, 0], valid: true }],
      transformable: true,
      connections: [a.parts.A.connections[0].toData()],
      conn_mask: [1],
    };
    a.getParts()[1].attributes = [Attribute.fromData(smart)];
    expect(a.transformComponents([1], translation(5)).value).not.toBeNull();
    const moved = a.getParts()[1].attributes[0].toData();
    expect(moved).toEqual({
      ...smart,
      values: [{ ...smart.values[0], value: moved.values[0].value }],
    });
    expect(new Vector3(...moved.values[0].value).distanceTo(new Vector3(7, 1, 0))).toBeLessThan(
      1e-6
    );
    roundtrip(a);
  });
  it('rejects extra contact graph edges and malformed transforms instead of silently dropping state', () => {
    const a = chain(fixture());
    expect(a.transformComponents([0], {}).diagnostics[0].code).toBe('invalid_transform');
    a.graph.addEdge(2, 0, 1, 0);
    const before = state(a);
    expect(a.disconnectPart(1).diagnostics[0].code).toBe('unsupported_graph');
    expect(state(a)).toEqual(before);
  });
});

describe('read-only collider reports', () => {
  it('reports all primary collider meshes without changing enforcement or state', () => {
    const a = fixture();
    a.placeFirstPart('A');
    a.placeDetachedPart('A');
    const before = state(a);
    expect(a.getCollisionReport()).toEqual([
      { firstId: 0, secondId: 1, firstBlocked: true, secondBlocked: true },
    ]);
    expect(state(a)).toEqual(before);
    const p = a.getParts()[0],
      q = a.getParts()[1];
    p.collider.geometry[0].position.x = 10;
    expect(a.getCollisionReport()).toEqual([]);
    p.collider.geometry.push(q.collider.geometry[0].clone());
    expect(a.getCollisionReport()).toHaveLength(1);
  });
  it('retains directed multi-variant availability and never changes validConnections', () => {
    const a = fixture();
    a.placeFirstPart('A');
    a.placeDetachedPart('A');
    const part = a.getParts()[0],
      free = part.geo.clone();
    free.position.x = 10;
    part.collider = new Collider([part.geo, free], true, true, part.connections, [99]);
    const report = a.getCollisionReport()[0];
    expect(report.firstBlocked).toBe(false);
    expect(report.secondBlocked).toBe(true);
    expect(part.collider.validConnections).toEqual([99]);
  });
});
