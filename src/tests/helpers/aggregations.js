/** WaspJS tests — shared Aggregation builders, ID remapping and state round-trip checks. */
import { expect } from 'vitest';
import { Aggregation, Rule, importAggregation } from '../../index.js';
import { boxPart, corpusParts, corpusRules } from './parts.js';
import { clone } from './data.js';

/** Every directed Rule between all connections of the given Parts. */
export function allPairRules(parts) {
  return parts.flatMap((a) =>
    parts.flatMap((b) =>
      a.connections.flatMap((ca) =>
        b.connections.map((cb) => new Rule(a.name, ca.id, b.name, cb.id))
      )
    )
  );
}

/** Box Parts A (length 2) and B (length 4) with all-pair Rules; collision checks off. */
export function boxAssembly({ parts = [boxPart('A'), boxPart('B', { length: 4 })] } = {}) {
  const assembly = new Aggregation('boxes', parts, allPairRules(parts), 42);
  assembly.collisionCheck = false;
  return assembly;
}

/** Grow a straight chain of A Parts from the +X connection; IDs 0..count-1. */
export function chain(assembly, count = 3) {
  let part = assembly.placeFirstPart('A').value;
  for (let i = 1; i < count; i++) part = assembly.placePartAtConnection(part.id, 1, 'A', 0).value;
  return assembly;
}

/** The GH rules corpus as an Aggregation with collision checks on. */
export const corpusAggregation = (name = 'corpus', rules = corpusRules()) =>
  new Aggregation(name, corpusParts(), rules, 42);

/** Corpus Part A followed by `size - 1` B Parts, each at connection 0 of the previous Part. */
export function corpusChain(size = 3) {
  const aggregation = corpusAggregation('state');
  expect(aggregation.placeFirstPart('A').value).not.toBeNull();
  for (let i = 1; i < size; i++)
    expect(aggregation.placePartAtConnection(i - 1, 0, 'B', 1).value).not.toBeNull();
  return aggregation;
}

/**
 * Copy of a serialized Aggregation whose placed Part IDs are replaced, in sequence order,
 * by `ids`; the sequence is then `sequence` and the graph is left for the reader to rebuild.
 */
export function remapPartIds(data, ids, sequence = ids) {
  const copy = clone(data);
  const mapping = new Map(data.aggregated_parts_sequence.map((id, i) => [id, ids[i]]));
  const map = (id) => (id === null ? null : mapping.get(id));
  const records = Object.values(copy.aggregated_parts).map((part) => ({
    ...part,
    id: map(part.id),
    parent: map(part.parent),
    children: part.children.map(map),
  }));
  copy.aggregated_parts = Object.fromEntries(records.map((part) => [part.id, part]));
  copy.aggregated_parts_sequence = sequence;
  copy.graph = {};
  return copy;
}

/** Everything a rejected edit must leave unchanged: export, next ID and removed Parts. */
export function assemblyState(assembly) {
  return {
    data: clone(assembly.toData()),
    nextId: assembly._nextId,
    removed: [...assembly.removedParts],
  };
}

/** Full and Light exports import without diagnostics and keep IDs, topology, graph and frames. */
export function expectRoundtrip(assembly) {
  const topology = (a) =>
    a.getParts().map((part) => [part.id, part.parent, part.children, part.activeConnections]);
  const ids = assembly.getParts().map((part) => part.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const includeGeometry of [true, false]) {
    const result = importAggregation({
      format: 'core',
      data: clone(assembly.toData(includeGeometry)),
    });
    expect(result.diagnostics).toEqual([]);
    const loaded = result.value;
    expect(topology(loaded)).toEqual(topology(assembly));
    expect(loaded.graph.toData()).toEqual(assembly.graph.toData());
    for (const [i, part] of assembly.getParts().entries()) {
      const origin = loaded.getParts()[i].connections[0].plane.origin;
      expect(origin.distanceTo(part.connections[0].plane.origin)).toBeLessThan(1e-5);
    }
  }
}
