/** WaspJS — JS-specific ID exhaustion and sequence-independent editing regressions. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Part, Rule, importAggregation } from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';
const clone = (value) => globalThis.structuredClone(value);
const maxId = Number.MAX_SAFE_INTEGER;
function assembly() {
  const parts = corpus.parts.map((raw) => Part.fromData(clone(raw)));
  return new Aggregation('editing', parts, corpus.rules.map(Rule.fromData), 42);
}
function remap(aggregation, ids, full = true, sequence = ids) {
  const data = clone(aggregation.toData(full));
  const mapping = new Map(aggregation.getParts().map((part, i) => [part.id, ids[i]]));
  const map = (id) => (id === null ? null : mapping.get(id));
  const records = Object.values(data.aggregated_parts).map((part) => ({
    ...part,
    id: map(part.id),
    parent: map(part.parent),
    children: part.children.map(map),
  }));
  data.aggregated_parts = Object.fromEntries(records.map((part) => [part.id, part]));
  data.aggregated_parts_sequence = sequence;
  data.graph = {};
  const loaded = importAggregation({ format: 'core', data });
  expect(loaded.diagnostics).toEqual([]);
  expect(loaded.value).not.toBeNull();
  return loaded.value;
}
function state(aggregation) {
  return {
    data: clone(aggregation.toData()),
    nextId: aggregation._nextId,
    removed: [...aggregation.removedParts],
  };
}
function roundtrip(aggregation) {
  const ids = aggregation.getParts().map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const full of [true, false]) {
    const data = aggregation.toData(full);
    expect(Object.keys(data.aggregated_parts)).toHaveLength(ids.length);
    const loaded = importAggregation({ format: 'core', data });
    expect(loaded.diagnostics).toEqual([]);
    expect(loaded.value.getParts().map((p) => p.id)).toEqual(ids);
  }
}
describe('safe numeric Part ID allocation', () => {
  it.each([
    [maxId, true],
    [maxId, false],
    [maxId - 1, true],
    [maxId - 1, false],
  ])('keeps imported ID %s safe through Full=%s continuation and export', (id, full) => {
    const source = assembly();
    source.placeFirstPart('A');
    const a = remap(source, [id], full);
    let parentId = id;
    if (id < maxId) {
      const placed = a.placePartAtConnection(id, 0, 'B', 1);
      expect(placed.value !== null).toBe(true);
      expect(placed.value.id).toBe(maxId);
      parentId = placed.value.id;
    }
    const before = state(a);
    for (let repeat = 0; repeat < 2; repeat++) {
      expect(a.placePartAtConnection(parentId, 0, 'B', 1)).toMatchObject({
        value: null,
        diagnostics: [{ code: 'id_exhausted' }],
      });
      expect(state(a)).toEqual(before);
    }
    roundtrip(a);
  });
  it.each(['placeFirstPart', 'addFirstPartToAggregation', 'addPartToAggregation'])(
    '%s uses the last safe seed ID once, including after removal',
    (method) => {
      const source = assembly();
      source.placeFirstPart('A');
      const a = remap(source, [maxId - 1]);
      a.removePartFromAggregation(maxId - 1);
      const seeded = a[method]('A');
      expect(seeded.value).not.toBeNull();
      expect(a.getParts().map((p) => p.id)).toEqual([maxId]);
      roundtrip(a);
      a.removePartFromAggregation(maxId);
      const draw = vi.spyOn(a, 'randomFn');
      const before = state(a);
      const stopped = a[method]('A');
      expect(stopped).toMatchObject({ value: null, diagnostics: [{ code: 'id_exhausted' }] });
      expect(draw).not.toHaveBeenCalled();
      expect(state(a)).toEqual(before);
    }
  );
  it('stops random attachment and batch growth before drawing or changing slots', () => {
    const source = assembly();
    source.placeFirstPart('A');
    const a = remap(source, [maxId]);
    const draw = vi.spyOn(a, 'randomFn');
    const before = state(a);
    expect(a.addPartToAggregation().value !== null).toBe(false);
    expect(a.aggregateRandom(2).value.completed).toBe(false);
    expect(draw).not.toHaveBeenCalled();
    expect(state(a)).toEqual(before);
    a.removePartFromAggregation(maxId);
    const empty = state(a);
    expect(a.aggregateRandom(1).value.completed).toBe(false);
    expect(state(a)).toEqual(empty);
  });
  it('keeps completed random batch progress when the next ID is exhausted', () => {
    const source = assembly();
    source.placeFirstPart('A');
    const a = remap(source, [maxId - 1]);
    a.collisionCheck = false;
    expect(a.aggregateRandom(2).value.completed).toBe(false);
    expect(a.getParts().map((p) => p.id)).toEqual([maxId - 1, maxId]);
    roundtrip(a);
  });
});
describe('removal in reordered imports', () => {
  it.each([true, false])('removes a child listed before its parent (Full=%s)', (full) => {
    const source = assembly();
    source.placeFirstPart('A');
    source.placePartAtConnection(0, 0, 'B', 1);
    const a = remap(source, [0, 1], full, [1, 0]);
    const live = a.getParts();
    expect(a.removePartFromAggregation(1).value.map((part) => part.id)).toEqual([1]);
    expect(a.getParts()).toBe(live);
    expect(a.getParts()[0].activeConnections).toContain(0);
    roundtrip(a);
  });
  it('removes a branch by parent links in a mixed-ID import', () => {
    const source = assembly();
    source.placeFirstPart('A');
    source.placePartAtConnection(0, 0, 'B', 1);
    source.placePartAtConnection(0, 1, 'B', 0);
    source.placePartAtConnection(1, 0, 'B', 1);
    const a = remap(source, ['root', 70, 'side', 100], false, [100, 'side', 70, 'root']);
    const removed = a.removePartFromAggregation(70).value.map((part) => part.id);
    expect(removed.sort()).toEqual([70, 100].sort());
    expect(
      a
        .getParts()
        .map((part) => part.id)
        .sort()
    ).toEqual(['root', 'side'].sort());
    expect(a.getParts().find((part) => part.id === 'root').activeConnections).toContain(0);
    roundtrip(a);
  });
});
