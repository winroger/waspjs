/** WaspJS tests — batch placement under given IDs: rebuilds checked once, atomic, forward-only IDs. */
import { describe, expect, it } from 'vitest';
import { Aggregation, validatePlacedState } from '../index.js';
import { clone, translation } from './helpers/data.js';
import { assemblyState, boxAssembly, chain } from './helpers/aggregations.js';

/** The placeParts entry that re-places a placed Part under its ID, pose and joint. */
const entryOf = (part) =>
  part.parent === null
    ? { id: part.id, name: part.name, transform: part.transformation }
    : {
        id: part.id,
        name: part.name,
        parent: part.parent,
        connOnParent: part.connOnParent,
        connToParent: part.connToParent,
      };

/**
 * Two components: the A chain 0 → 1 → 2 with B Part 3 on connection 0 of Part 0, and
 * the B root 4 at y = 10 with A Part 5; ID 6 was allocated and removed.
 */
function twoComponents() {
  const assembly = chain(boxAssembly(), 3);
  assembly.placePartAtConnection(0, 0, 'B', 1);
  const root = assembly.placeDetachedPart('B', translation(0, 10)).value;
  assembly.placePartAtConnection(root.id, 1, 'A', 0);
  assembly.removePartFromAggregation(assembly.placePartAtConnection(5, 1, 'A', 0).value.id);
  return assembly;
}

/** A fresh Aggregation on the same definitions, as an app forks one for a rebuild. */
function fork(source) {
  const fresh = new Aggregation(source.name, source.getBaseParts(), source.rules, 42);
  fresh.collisionCheck = source.collisionCheck;
  fresh.nextId = source.nextId;
  return fresh;
}

const byId = (assembly) =>
  Object.fromEntries(assembly.getParts().map((part) => [part.id, part.toData()]));

describe('Aggregation.placeParts', () => {
  it('replays a component under its IDs against unchanged, directly assigned components', () => {
    const source = twoComponents();
    const ids = source.getParts().map((part) => part.id);
    expect(ids).toEqual([0, 1, 2, 3, 4, 5]);
    expect(source.nextId).toBe(7);
    const affected = new Set(source.getComponentIds(1));
    // The app shares the unchanged component's Parts and keeps no graph for them, so
    // the fork is incomplete until the batch is placed.
    const fresh = fork(source);
    fresh.aggregatedParts = source.getParts().filter((part) => !affected.has(part.id));
    expect(validatePlacedState(fresh).map((item) => item.code)).toContain('invalid_graph');
    const entries = source
      .getParts()
      .filter((part) => affected.has(part.id))
      .map(entryOf);
    const { value, diagnostics } = fresh.placeParts(entries);
    expect(diagnostics).toEqual([]);
    expect(value.map((part) => part.id)).toEqual([0, 1, 2, 3]);
    expect(fresh.getParts().map((part) => part.id)).toEqual([4, 5, 0, 1, 2, 3]);
    expect(validatePlacedState(fresh)).toEqual([]);
    // Same poses, joints, slots and rule tables as the source; the allocator never moves back.
    expect(byId(fresh)).toEqual(byId(source));
    expect(fresh.graph.toData()).toEqual(source.graph.toData());
    expect(fresh.nextId).toBe(7);
    expect(fresh.getParts()[0]).toBe(source.getParts()[4]);
    // Entries may list children before their parents; siblings follow placement order.
    const reversed = fork(source);
    reversed.aggregatedParts = [...fresh.getParts().slice(0, 2)];
    const backwards = reversed.placeParts([...entries].reverse()).value;
    expect(backwards.map((part) => part.id)).toEqual([3, 2, 1, 0]);
    expect(backwards[3].children).toEqual([3, 1]);
    const sourcePose = (id) => source.getParts().find((part) => part.id === id).transformation;
    for (const part of backwards)
      expect(part.transformation.elements).toEqual(sourcePose(part.id).elements);
    expect(validatePlacedState(reversed)).toEqual([]);
    // A replacement re-poses the children through their joints.
    const replaced = fork(source);
    replaced.aggregatedParts = [...fresh.getParts().slice(0, 2)];
    const swap = entries.map((entry) => (entry.id === 1 ? { ...entry, name: 'B' } : entry));
    const rebuilt = replaced.placeParts(swap).value;
    const direct = chain(boxAssembly(), 1);
    const b = direct.placePartAtConnection(0, 1, 'B', 0).value;
    const grandchild = direct.placePartAtConnection(b.id, 1, 'A', 0).value;
    const placed = rebuilt.find((part) => part.id === 2);
    expect(placed.transformation.elements).toEqual(grandchild.transformation.elements);
  });

  it('allocates IDs after explicit ones and never moves nextId back', () => {
    const assembly = chain(boxAssembly(), 2);
    assembly.removePartFromAggregation(1);
    expect(assembly.nextId).toBe(2);
    const { value } = assembly.placeParts([
      { name: 'A', parent: 0, connOnParent: 1, connToParent: 0 },
      { id: 1, name: 'B', transform: translation(0, 5) },
      { id: 9, name: 'A', parent: 1, connOnParent: 1, connToParent: 0 },
      { name: 'A' },
    ]);
    expect(value.map((part) => part.id)).toEqual([10, 1, 9, 11]);
    expect(assembly.nextId).toBe(12);
    expect(value[0].parent).toBe(0);
    expect(value[3].transformation.elements).toEqual(assembly.parts.A.transformation.elements);
    expect(validatePlacedState(assembly)).toEqual([]);
    expect(assembly.placeParts([{ id: 'label', name: 'A', transform: null }]).value[0].id).toBe(
      'label'
    );
    expect(assembly.nextId).toBe(12);
  });

  it('attaches to a placed parent through a copy that shares its geometry', () => {
    const assembly = chain(boxAssembly(), 2);
    const parent = assembly.getParts()[1];
    const { value } = assembly.placeParts([
      { name: 'B', parent: 1, connOnParent: 1, connToParent: 0 },
    ]);
    const staged = assembly.getParts()[1];
    expect(staged).not.toBe(parent);
    expect(staged.geo).toBe(parent.geo);
    expect(staged.connections).toBe(parent.connections);
    expect(staged.children).toEqual([value[0].id]);
    expect(staged.activeConnections).toEqual([]);
    // The committed Part, which another Aggregation may share, is unchanged.
    expect(parent.children).toEqual([]);
    expect(parent.activeConnections).toEqual([1]);
    expect(validatePlacedState(assembly)).toEqual([]);
  });

  it.each([
    ['an empty batch', [], 'invalid_selection', 'entries'],
    ['an unknown entry key', [{ name: 'A', pose: null }], 'invalid_option', 'entries[0].pose'],
    ['a missing definition', [{ name: 'Z' }], 'unknown_part', 'entries[0].name'],
    ['a placed ID', [{ id: 2, name: 'A' }], 'duplicate_id', 'entries[0].id'],
    [
      'a repeated ID',
      [
        { id: 7, name: 'A' },
        { id: '7', name: 'A' },
      ],
      'duplicate_id',
      'entries[1].id',
    ],
    ['an invalid ID', [{ id: 1.5, name: 'A' }], 'invalid_id', 'entries[0].id'],
    [
      'a joint without a parent',
      [{ name: 'A', connToParent: 0 }],
      'invalid_parent',
      'entries[0].parent',
    ],
    [
      'a pose on a connected Part',
      [{ name: 'A', parent: 2, connOnParent: 1, connToParent: 0, transform: translation(1) }],
      'invalid_transform',
      'entries[0].transform',
    ],
    [
      'a pose that is no matrix',
      [{ name: 'A', transform: {} }],
      'invalid_transform',
      'entries[0].transform',
    ],
    [
      'an unknown parent',
      [{ name: 'A', parent: 9, connOnParent: 1, connToParent: 0 }],
      'unknown_parent',
      'entries[0].parent',
    ],
    [
      'an occupied parent slot',
      [{ name: 'A', parent: 1, connOnParent: 1, connToParent: 0 }],
      'inactive_connection',
      'entries[0].connOnParent',
    ],
    [
      'a slot two entries claim',
      [
        { name: 'A', parent: 2, connOnParent: 1, connToParent: 0 },
        { name: 'B', parent: 2, connOnParent: 1, connToParent: 0 },
      ],
      'inactive_connection',
      'entries[1].connOnParent',
    ],
    [
      'a missing connection',
      [{ name: 'A', parent: 2, connOnParent: 1, connToParent: 5 }],
      'unknown_connection',
      'entries[0].connToParent',
    ],
    [
      'a cyclic parent chain',
      [
        { id: 10, name: 'A', parent: 11, connOnParent: 1, connToParent: 0 },
        { id: 11, name: 'A', parent: 10, connOnParent: 1, connToParent: 0 },
      ],
      'cyclic_hierarchy',
      'entries[0].parent',
    ],
  ])('rejects %s and leaves the assembly unchanged', (_, entries, code, path) => {
    const assembly = chain(boxAssembly(), 3);
    const before = assemblyState(assembly);
    const parts = [...assembly.getParts()];
    const result = assembly.placeParts(entries);
    expect(result.value).toBeNull();
    expect(result.diagnostics).toMatchObject([{ severity: 'error', code, path }]);
    expect(assemblyState(assembly)).toEqual(before);
    expect(assembly.getParts()).toEqual(parts);
    expect(assembly.getParts()[2].activeConnections).toEqual([1]);
  });

  it('requires an active rule and checks collisions in placement order', () => {
    const assembly = boxAssembly();
    assembly.rules = assembly.rules.filter((rule) => rule.partB !== 'B');
    chain(assembly, 1);
    expect(
      assembly.placeParts([{ name: 'B', parent: 0, connOnParent: 1, connToParent: 0 }])
        .diagnostics[0]
    ).toMatchObject({ code: 'no_matching_rule', path: 'entries[0]' });
    assembly.collisionCheck = true;
    const overlap = [
      { id: 5, name: 'A', transform: translation(0, 3) },
      { name: 'A', transform: translation(0, 3.1) },
    ];
    expect(assembly.placeParts(overlap).diagnostics[0]).toMatchObject({
      code: 'collision',
      path: 'entries[1]',
    });
    assembly.collisionPolicy = 'off';
    expect(assembly.placeParts(overlap).value).toHaveLength(2);
    expect(assembly.getCollisionReport()).toHaveLength(1);
  });

  it('rejects stored graph edges beyond the parent joints instead of dropping them', () => {
    const assembly = chain(boxAssembly(), 3);
    assembly.graph.addEdge(0, 2, 1, 0);
    const data = clone(assembly.toData());
    expect(assembly.placeParts([{ name: 'A' }]).diagnostics[0].code).toBe('unsupported_graph');
    expect(assembly.toData()).toEqual(data);
  });
});
