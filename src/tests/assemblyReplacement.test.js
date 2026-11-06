/** Simultaneous replacement shares authoritative pose evaluation with previews. */
import { describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { Rule, analyzeConnectionAlternatives, matchConnectionFrames } from '../index.js';
import { definition, fixture, chain, translation, state, roundtrip } from './helpers/editing.js';

describe('checked advisory frame Operations', () => {
  const options = { units: 'mm', angularTolerance: 1e-6, positionTolerance: 1e-6 };
  it('reports alternatives without suppressing independent coincident connections', () => {
    const part = definition('A', 2, true),
      before = part.toData();
    const result = analyzeConnectionAlternatives({ ...options, part });
    expect(result.value.groups.map((g) => g.connectionIds)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    result.value.groups[0].origin.x = 500;
    expect(part.toData()).toEqual(before);
    expect(part.activeConnections).toEqual([0, 1, 2, 3]);
  });
  it('maps different authored dimensions conservatively, rejects symmetry and accepts explicit intent', () => {
    const source = definition('A'),
      target = definition('B', 4);
    const input = { source, target, units: 'mm', angularTolerance: 1e-6 };
    expect([...matchConnectionFrames(input).value]).toEqual([
      [0, 0],
      [1, 1],
    ]);
    target.connections.push(target.connections[0].copy());
    target.connections[2].id = 2;
    expect(matchConnectionFrames(input).diagnostics[0].code).toBe('ambiguous_mapping');
    expect([
      ...matchConnectionFrames({
        ...input,
        mapping: new Map([
          [0, 0],
          [1, 1],
        ]),
      }).value,
    ]).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(
      matchConnectionFrames({
        ...input,
        mapping: new Map([
          [0, 0],
          [1, 0],
        ]),
      }).value
    ).toBeNull();
  });
  it('validates missing units, malformed frames, option shape and finite tolerances', () => {
    expect(analyzeConnectionAlternatives(null).value).toBeNull();
    expect(
      analyzeConnectionAlternatives({ part: definition(), angularTolerance: -1 }).value
    ).toBeNull();
    const source = definition();
    source.connections[0].plane.xAxis.set(0, 0, 0);
    expect(
      matchConnectionFrames({ source, target: definition(), units: 'mm', angularTolerance: 1e-6 })
        .diagnostics[0].code
    ).toBe('invalid_frame');
  });
});

describe('authored joint reorientation', () => {
  it('offers no invented choices by default, then applies explicit authored variants to the branch', () => {
    const a = fixture({ parts: [definition('A', 2, true)] });
    a.placeFirstPart('A');
    a.placePartAtConnection(0, 2, 'A', 0);
    a.placePartAtConnection(1, 2, 'A', 0);
    expect(a.getJointOrientations(1)).toHaveLength(1);
    const choices = a.getJointOrientations(1, {
      parentConnectionIds: [2, 3],
      childConnectionIds: [0, 1],
    });
    expect(choices).toHaveLength(4);
    const nextId = a._nextId;
    expect(a.orientJoint(1, 3, 0).diagnostics).toEqual([]);
    expect(a.getParts()[1].connOnParent).toBe(3);
    expect(a.getParts()[0].activeConnections).toContain(2);
    expect(a.getParts()[0].activeConnections).not.toContain(3);
    expect(a.getParts()[2].connections[0].plane.xAxis.z).toBeCloseTo(1);
    expect(a._nextId).toBe(nextId);
    roundtrip(a);
  });
  it('rejects occupied or unruled variants without mutation', () => {
    const a = chain(fixture());
    const before = state(a);
    expect(a.orientJoint(1, 0, 1).value).toBeNull();
    expect(a.orientJoint(1, 99, 0).value).toBeNull();
    expect(state(a)).toEqual(before);
  });
});

describe('same-library simultaneous replacement', () => {
  it('evaluates the final state when every sequential intermediate is invalid', () => {
    const a = chain(fixture(), 2);
    // Disallow mixed A/B joints while retaining A/A and B/B, including on placed tables.
    a.rules = a.rules.filter((r) => r.partA === r.partB);
    for (const p of a.getParts()) for (const c of p.connections) c.generateRulesTable(a.rules);
    const before = state(a);
    expect(a.replaceParts(new Map([[1, 'B']])).value).toBeNull();
    expect(
      a.replaceParts(new Map([[0, 'B']]), { rootAnchors: new Map([[0, 0]]) }).value
    ).toBeNull();
    expect(state(a)).toEqual(before);
    const result = a.replaceParts(
      new Map([
        [0, 'B'],
        [1, 'B'],
      ]),
      { rootAnchors: new Map([[0, 0]]) }
    );
    expect(result.diagnostics).toEqual([]);
    expect(a.getParts().map((p) => [p.id, p.name, p.parent])).toEqual([
      [0, 'B', null],
      [1, 'B', 0],
    ]);
    expect(a.getParts()[0].connections[0].plane.origin.x).toBeCloseTo(-1);
    expect(a.getParts()[1].connections[0].plane.origin.x).toBeCloseTo(3);
    roundtrip(a);
  });
  it('reflows unchanged neighbors, preserves unrelated roots and matches geometry-free preview poses', () => {
    const a = chain(fixture());
    const independent = a.placeDetachedPart('B', translation(30)).value;
    const before = state(a),
      changes = new Map([[1, 'B']]);
    const spy = vi.spyOn(a.parts.B, 'transform');
    const preview = a.getReplacementPlan(changes).value;
    expect(spy).not.toHaveBeenCalled();
    expect(preview.geometryChecked).toBe(false);
    expect(state(a)).toEqual(before);
    const result = a.replaceParts(changes).value;
    expect(result.replacedIds).toEqual([1]);
    expect(a.getParts()[2].name).toBe('A');
    expect(a.getParts()[2].transformation.elements[12]).toBeCloseTo(6);
    expect(a.getParts()[3]).toBe(independent);
    for (const entry of preview.placements)
      expect(a.getParts().find((p) => p.id === entry.partId).transformation.elements).toEqual(
        entry.transform.elements
      );
    roundtrip(a);
  });
  it('requires a root anchor and protects all explicitly fixed frames', () => {
    const a = chain(fixture());
    const before = state(a);
    expect(a.replaceParts(new Map([[0, 'B']])).diagnostics[0].code).toBe('missing_anchor');
    expect(
      a.replaceParts(new Map([[1, 'B']]), { fixedContacts: [{ partId: 2, connectionId: 1 }] })
        .diagnostics[0].code
    ).toBe('fixed_contact');
    expect(state(a)).toEqual(before);
    expect(
      a.replaceParts(new Map([[0, 'B']]), {
        rootAnchors: new Map([[0, 0]]),
        fixedContacts: [{ partId: 0, connectionId: 0 }],
      }).value
    ).not.toBeNull();
    roundtrip(a);
  });
  it('stages stock refunds/debits together and preserves default instance metadata', () => {
    const a = chain(fixture({ stock: [2, 2] }), 2);
    a.getParts()[0].attributes[0].note.value = 'instance';
    const before = state(a);
    const changes = new Map([
      [0, 'B'],
      [1, 'B'],
    ]);
    expect(a.replaceParts(changes, { rootAnchors: new Map([[0, 0]]) }).value).not.toBeNull();
    expect(a.catalog.dict).toEqual({ A: 2, B: 0 });
    expect(a.getParts()[0].attributes[0].note.value).toBe('instance');
    const next = a._nextId;
    expect(
      a.replaceParts(
        new Map([
          [0, 'A'],
          [1, 'A'],
        ]),
        { rootAnchors: new Map([[0, 0]]), attributes: 'definition' }
      ).value
    ).not.toBeNull();
    expect(a.getParts()[0].attributes[0].note.value).toBe('owned');
    expect(a._nextId).toBe(next);
    expect(before.next).toBe(next);
    roundtrip(a);
    const blocked = chain(fixture({ stock: [2, 1] }), 2),
      untouched = state(blocked);
    expect(
      blocked.replaceParts(changes, { rootAnchors: new Map([[0, 0]]) }).diagnostics[0].code
    ).toBe('unavailable_part');
    expect(state(blocked)).toEqual(untouched);
  });
  it('rejects ambiguity, stale IDs, unsupported options and modes without inventing definitions', () => {
    const a = chain(fixture()),
      before = state(a);
    expect(a.replaceParts(new Map([[1, 'missing']])).value).toBeNull();
    expect(a.replaceParts(new Map([[99, 'B']])).value).toBeNull();
    expect(a.replaceParts(new Map([[1, 'B']]), { catalog: {} }).value).toBeNull();
    expect(a.replaceParts(new Map([[1, 'B']]), { attributes: 'guess' }).value).toBeNull();
    expect(
      a.replaceParts(new Map([[1, 'B']]), { connectionMappings: new Map([[1, new Map([[0, 0]])]]) })
        .value
    ).toBeNull();
    expect(state(a)).toEqual(before);
    a.mode = 2;
    expect(a.getReplacementPlan(new Map([[1, 'B']])).diagnostics[0].code).toBe('unsupported_mode');
  });
  it('retains nonidentity base poses, does not mutate preview matrices and enforces final collisions', () => {
    const a = chain(
      fixture({ parts: [definition('A'), definition('B', 4).transform(translation(10))] })
    );
    const plan = a.getReplacementPlan(new Map([[1, 'B']])).value;
    const expected = plan.placements.find((p) => p.partId === 1).transform.clone();
    plan.placements[0].transform.multiply(new Matrix4().makeTranslation(99, 0, 0));
    expect(a.replaceParts(new Map([[1, 'B']])).value).not.toBeNull();
    expect(a.getParts()[1].transformation.elements).toEqual(expected.elements);
    roundtrip(a);
    const future = a
      .getReplacementPlan(new Map([[1, 'A']]))
      .value.placements.find((p) => p.partId === 2);
    a.placeDetachedPart('A', future.transform);
    a.collisionCheck = true;
    const before = state(a);
    expect(a.replaceParts(new Map([[1, 'A']])).diagnostics[0].code).toBe('collision');
    expect(state(a)).toEqual(before);
  });
});

describe('invocation-scoped ordered rule index', () => {
  it('preserves duplicates, inactive metadata and mutation visibility against direct table generation', () => {
    const part = definition(),
      r = new Rule('A', 0, 'A', 1, false);
    const rules = [r, r, new Rule('B', 0, 'A', 1), new Rule('A', 1, 'A', 0)];
    for (let pass = 0; pass < 3; pass++) {
      part.resetPart(rules);
      for (const connection of part.connections) {
        const direct = connection.copy();
        direct.generateRulesTable(rules);
        expect(connection.rulesTable).toEqual(direct.rulesTable);
        expect(connection.activeRules).toEqual(direct.activeRules);
      }
      r.connectionA = 1;
      rules.push(new Rule('A', 0, 'A', 1));
    }
    part.connections[0].rulesTable.length = 0;
    expect(rules).toHaveLength(7);
  });
  it('retains custom Connection rule generation and sparse-array direct behavior', () => {
    const part = definition();
    const spy = vi.spyOn(part.connections[0], 'generateRulesTable');
    const rules = [];
    rules[2] = new Rule('A', 0, 'A', 1);
    part.resetPart(rules);
    expect(spy).toHaveBeenCalledWith(rules);
    expect(part.connections[0].rulesTable).toHaveLength(1);
  });
});
