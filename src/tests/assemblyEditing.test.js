/** JS assembly edits retain the existing GH transport representation. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { Aggregation } from '../index.js';
import { fixture, definition, translation, chain, state, roundtrip } from './helpers/editing.js';

describe('staged topology primitives', () => {
  it('edits and queries a 1,000-Part chain with indexed lookups', () => {
    const a = chain(fixture(), 1000);
    const start = Date.now();
    expect(a.getComponentIds(999)).toHaveLength(1000);
    expect(a.disconnectPart(500).value.id).toBe(500);
    expect(a.getBranchIds(500)).toHaveLength(500);
    const ids = a.getParts().map((part) => part.id);
    expect(a.transformComponents(ids, translation(0, 0, 5)).value).toHaveLength(1000);
    expect(a.getValidPlacementsForPart('A')).toHaveLength(8);
    // Generous bound: the quadratic lookups took several hundred milliseconds here.
    expect(Date.now() - start).toBeLessThan(2000);
  });
  it('places multiple roots at cumulative poses with transformed bases and independent meshes', () => {
    const base = definition().transform(translation(10));
    const a = fixture({ parts: [base] });
    expect(a.placeDetachedPart('A').value.transformation.elements[12]).toBe(10);
    const added = a.placeDetachedPart('A', translation(30)).value;
    expect(added.geo.position.x).toBeCloseTo(30);
    expect(added.connections[0].plane.origin.x).toBe(29);
    expect(base.connections[0].plane.origin.x).toBe(9);
    expect(added.geo.geometry).not.toBe(base.geo.geometry);
    roundtrip(a);
  });
  it('disconnects one edge, retaining both sides and stable IDs', () => {
    const a = chain(fixture());
    const poses = a.getParts().map((p) => p.transformation.elements.slice());
    expect(a.disconnectPart(1).value.parent).toBeNull();
    expect(a.getComponentIds(0)).toEqual([0]);
    expect(a.getComponentIds(2)).toEqual([1, 2]);
    expect(a.getBranchIds(1)).toEqual([1, 2]);
    expect(a.getParts().map((p) => p.transformation.elements)).toEqual(poses);
    expect(a.getParts()[0].activeConnections).toContain(1);
    expect(a.getParts()[1].activeConnections).toContain(0);
    roundtrip(a);
  });
  it('removes only one junction; subtree removal retains its meaning', () => {
    const a = chain(fixture());
    expect(a.removePartOnly(1).value.id).toBe(1);
    expect(a.getParts().map((p) => [p.id, p.parent])).toEqual([
      [0, null],
      [2, null],
    ]);
    roundtrip(a);
    const b = chain(fixture());
    expect(b.removePartFromAggregation(1).value.map((p) => p.id)).toEqual([1, 2]);
  });
  it('rejects invalid edits without changing geometry or allocation', () => {
    const a = chain(fixture());
    a.collisionCheck = true;
    const before = state(a);
    expect(a.disconnectPart(0).value).toBeNull();
    expect(a.removePartOnly('missing').value).toBeNull();
    expect(a.placeDetachedPart('A').value).toBeNull();
    expect(a.transformComponents([0], new Matrix4().makeScale(2, 2, 2)).value).toBeNull();
    expect(state(a)).toEqual(before);
  });
  it('handles imported textual IDs and noncontiguous numeric IDs', () => {
    const a = chain(fixture());
    const data = a.toData();
    const ids = ['root', 42, 'tip'];
    const map = (id) => (id === null ? null : ids[id]);
    const parts = Object.values(data.aggregated_parts).map((p) => ({
      ...p,
      id: map(p.id),
      parent: map(p.parent),
      children: p.children.map(map),
    }));
    data.aggregated_parts = Object.fromEntries(parts.map((p) => [p.id, p]));
    data.aggregated_parts_sequence = ids;
    data.graph = {};
    const b = Aggregation.fromData(data);
    expect(b.getComponentIds('tip')).toEqual(ids);
    expect(b.disconnectPart(42).value.id).toBe(42);
    expect(b.getComponentIds('tip')).toEqual([42, 'tip']);
    roundtrip(b);
  });
  it('checks detached collisions atomically and safe ID exhaustion', () => {
    const a = fixture();
    a.placeFirstPart('A');
    a.collisionCheck = true;
    const before = state(a);
    expect(a.placeDetachedPart('A').diagnostics[0].code).toBe('collision');
    expect(state(a)).toEqual(before);
    a._nextId = Number.MAX_SAFE_INTEGER;
    expect(a.placeDetachedPart('A', translation(20)).value.id).toBe(Number.MAX_SAFE_INTEGER);
    const exhausted = state(a);
    expect(a.placeDetachedPart('A', translation(30)).diagnostics[0].code).toBe('id_exhausted');
    expect(state(a)).toEqual(exhausted);
  });
});

describe('exact-selection runtime fragments', () => {
  it('copies only selected vertices and preserves internal joints with released boundaries', () => {
    const a = chain(fixture(), 11);
    const captured = a.extractFragment([3, 4]).value;
    expect(captured.parts.map((p) => p.id)).toEqual([3, 4]);
    expect(captured.parts[0].parent).toBeNull();
    expect(captured.parts[0].activeConnections).toContain(0);
    expect(captured.parts[1].children).toEqual([]);
    expect(captured.parts[1].activeConnections).toContain(1);
    const result = a.insertFragment(captured, translation(0, 10)).value;
    expect([...result.idMap]).toEqual([
      [3, 11],
      [4, 12],
    ]);
    expect(result.parts.map((p) => p.parent)).toEqual([null, 11]);
    expect(a.getComponentIds(11)).toEqual([11, 12]);
    expect(a.getParts()).toHaveLength(13);
    roundtrip(a);
  });
  it('captures disconnected selections independently of later source changes and repeated inserts', () => {
    const a = chain(fixture());
    const fragment = a.extractFragment([0, 2]).value;
    a.removePartFromAggregation(0);
    const one = a.insertFragment(fragment).value.parts;
    const two = a.insertFragment(fragment, translation(0, 20)).value.parts;
    expect(one.map((p) => p.parent)).toEqual([null, null]);
    one[0].attributes[0].values[0].value.label = 'changed';
    one[0].geo.geometry.attributes.position.setX(0, 100);
    expect(two[0].attributes[0].values[0].value.label).toBe('owned');
    expect(fragment.parts[0].attributes[0].values[0].value.label).toBe('owned');
    expect(two[0].geo.geometry.attributes.position.getX(0)).not.toBe(100);
    roundtrip(a);
  });
  it('rejects incompatible definitions, foreign fragments and multi-insert ID exhaustion atomically', () => {
    const a = chain(fixture());
    const fragment = a.extractFragment([0, 1]).value;
    let before = state(a);
    expect(a.insertFragment({ parts: fragment.parts }).value).toBeNull();
    expect(state(a)).toEqual(before);
    const b = fixture({ parts: [definition('A', 3)] });
    expect(b.insertFragment(fragment).diagnostics[0].code).toBe('incompatible_definition');
    const c = fixture();
    c._nextId = Number.MAX_SAFE_INTEGER;
    before = state(c);
    expect(c.insertFragment(fragment).diagnostics[0].code).toBe('id_exhausted');
    expect(state(c)).toEqual(before);
  });
  it('reports a placed Part without a base definition as a diagnostic', () => {
    const data = chain(fixture()).toData();
    data.parts = data.parts.filter((p) => p.name !== 'A');
    const a = Aggregation.fromData(data);
    const before = state(a);
    expect(a.extractFragment([0, 1])).toEqual({
      value: null,
      diagnostics: [
        expect.objectContaining({ severity: 'error', code: 'missing_base', path: 'partIds' }),
      ],
    });
    expect(state(a)).toEqual(before);
  });
});

describe('component movement and attachment', () => {
  it('moves a component only once for duplicate member selections, preserving custom rule selections', () => {
    const a = chain(fixture());
    const other = a.placeDetachedPart('B', translation(50)).value;
    a.getParts()[0].connections[0].activeRules = [0];
    const moved = a.transformComponents([0, 1, 2, 1], translation(10)).value;
    expect(moved.map((p) => p.transformation.elements[12])).toEqual([10, 12, 14]);
    expect(a.getParts()[3]).toBe(other);
    expect(a.getParts()[0].connections[0].activeRules).toEqual([0]);
    roundtrip(a);
  });
  it('joins through a nonroot member, reversing path edges and preserving IDs', () => {
    const a = chain(fixture());
    const parent = a.placeDetachedPart('B', translation(20)).value;
    const nextId = a._nextId;
    const result = a.attachComponent(2, 1, parent.id, 0);
    expect(result.diagnostics).toEqual([]);
    expect(a.getParts().map((p) => p.parent)).toEqual([1, 2, parent.id, null]);
    expect(a._nextId).toBe(nextId);
    roundtrip(a);
  });
  it('rejects cycles, unavailable targets and missing reverse rules without partial edits', () => {
    const a = chain(fixture());
    a.placeDetachedPart('B', translation(20));
    a.getParts()[2].connections[0].activeRules = [];
    const before = state(a);
    expect(a.attachComponent(2, 1, 3, 0).diagnostics[0].code).toBe('missing_reverse_rule');
    expect(a.attachComponent(0, 0, 2, 1).diagnostics[0].code).toBe('cycle');
    expect(a.attachComponent(0, 1, 3, 0).value).toBeNull();
    expect(state(a)).toEqual(before);
  });
});
