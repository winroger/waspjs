/** WaspJS tests — manual Part placement, open connections and placement queries. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Collider, Part, Rule, generateRules, importAggregation } from '../index.js';
import minimal from './fixtures/minimal-part.json';
import { clone } from './helpers/data.js';
import { boxPart } from './helpers/parts.js';
import { allPairRules, corpusAggregation, remapPartIds } from './helpers/aggregations.js';

/** Box Parts with all-pair Rules and collision checks on; empty colliders fall back to the display mesh. */
function boxes(names = ['A']) {
  const parts = names.map((name) => {
    const part = boxPart(name);
    part.collider = new Collider([]);
    return part;
  });
  return new Aggregation('placement', parts, allPairRules(parts), 42);
}

/** Box Parts A, B and C with generated Rules; A placed, optionally B at its +X connection. */
function seeded(hasChild = false) {
  const parts = ['A', 'B', 'C'].map((name) => boxPart(name));
  const aggregation = new Aggregation('queries', parts, generateRules({ parts }).value, 42);
  aggregation.collisionCheck = false;
  expect(aggregation.placeFirstPart('A').value).not.toBeNull();
  if (hasChild) expect(aggregation.placePartAtConnection(0, 1, 'B', 0).value).not.toBeNull();
  return aggregation;
}

function placementSummary(placements) {
  return placements.map(({ transformedPart, transform, ...placement }) => ({
    ...placement,
    transform: transform.elements,
    part: transformedPart.toData(),
  }));
}

describe('Aggregation.placeFirstPart', () => {
  it('places the named Part at the origin with ID 0 and returns the registered Part', () => {
    const aggregation = boxes();
    const result = aggregation.placeFirstPart('A');
    expect(Object.keys(result).sort()).toEqual(['diagnostics', 'value']);
    expect(result.diagnostics).toEqual([]);
    expect(result.value).toBe(aggregation.getParts()[0]);
    expect(result.value.name).toBe('A');
    expect(result.value.id).toBe(0);
    expect(result.value.transformation.elements).toEqual(boxPart().transformation.elements);
  });

  it('reports a non-empty Aggregation and an unknown Part name', () => {
    const aggregation = boxes();
    expect(aggregation.placeFirstPart('UNKNOWN')).toMatchObject({
      value: null,
      diagnostics: [{ severity: 'error', code: 'unknown_part', message: /no base definition/ }],
    });
    aggregation.placeFirstPart('A');
    expect(aggregation.placeFirstPart('A')).toMatchObject({
      value: null,
      diagnostics: [{ code: 'not_empty', message: /not empty/ }],
    });
  });

  it('throws unexpected implementation errors instead of diagnosing them', () => {
    const aggregation = corpusAggregation();
    const bug = Object.assign(new Error('unexpected implementation failure'), { code: 'HOST_BUG' });
    vi.spyOn(aggregation.parts.A, 'copy').mockImplementation(() => {
      throw bug;
    });
    expect(() => aggregation.placeFirstPart('A')).toThrow(bug);
  });
});

describe('Aggregation.placePartAtConnection', () => {
  it('places a Part at an open connection and consumes both connections', () => {
    const aggregation = boxes();
    aggregation.placeFirstPart('A');
    const open = aggregation.getOpenConnections().find((item) => item.connectionId === 0);
    const rule = open.rules.find((item) => item.partB === 'A' && item.connectionB === 1);
    const result = aggregation.placePartAtConnection(
      open.partId,
      open.connectionId,
      rule.partB,
      rule.connectionB
    );
    expect(result).toEqual({ value: aggregation.getParts()[1], diagnostics: [] });
    expect(result.value).toMatchObject({ id: 1, parent: 0, connOnParent: 0, connToParent: 1 });
    expect(aggregation.getParts()[0].activeConnections).toEqual([1]);
    expect(result.value.activeConnections).toEqual([0]);
  });

  it('reports an unknown parent or a consumed connection without changing state', () => {
    const aggregation = corpusAggregation();
    aggregation.placeFirstPart('A');
    expect(aggregation.placePartAtConnection(999, 0, 'B', 1)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unknown_parent' }],
    });
    expect(aggregation.placePartAtConnection(0, 0, 'B', 1).value).not.toBeNull();
    const before = clone(aggregation.toData());
    expect(aggregation.placePartAtConnection(0, 0, 'B', 1)).toMatchObject({
      value: null,
      diagnostics: [{ severity: 'error', code: 'inactive_connection', message: /not active/ }],
    });
    expect(aggregation.toData()).toEqual(before);
  });

  it('reports a rule connection that the base Part lacks without changing state', () => {
    const aggregation = new Aggregation('dangling', [boxPart('A')], [new Rule('A', 1, 'A', 5)], 42);
    aggregation.placeFirstPart('A');
    const before = clone(aggregation.toData());
    expect(aggregation.placePartAtConnection(0, 1, 'A', 5)).toEqual({
      value: null,
      diagnostics: [expect.objectContaining({ code: 'unknown_connection', path: 'connectionBId' })],
    });
    expect(aggregation.toData()).toEqual(before);
  });

  it('treats Object prototype names as unknown Parts but accepts a Part with such a name', () => {
    const name = 'constructor';
    expect(new Aggregation('empty', [], [], 42).placeFirstPart(name)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unknown_part' }],
    });
    const aggregation = corpusAggregation();
    aggregation.placeFirstPart('A');
    const before = aggregation.toData();
    expect(aggregation.placePartAtConnection(0, 0, name, 1)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unknown_part' }],
    });
    expect(aggregation.getValidPlacementsForPart(name)).toEqual([]);
    expect(aggregation.getValidPlacementsAtParent(name, 0)).toEqual([]);
    expect(aggregation.getValidPlacementsAtConnection(name, 0, 0)).toEqual([]);
    expect(aggregation.toData()).toEqual(before);

    const raw = clone(minimal);
    raw.name = name;
    const named = new Aggregation('named', [Part.fromData(raw)], [new Rule(name, 0, name, 0)], 42);
    expect(named.placeFirstPart(name).value.name).toBe(name);
    named.collisionCheck = false;
    expect(named.getValidPlacementsForPart(name)).toHaveLength(1);
    expect(named.placePartAtConnection(0, 0, name, 0).value.name).toBe(name);
    const imported = importAggregation({ format: 'core', data: named.toData(false) });
    expect(imported.value.getBaseParts()[0].name).toBe(name);
  });
});

describe('Aggregation open connections', () => {
  it('lists every open connection with its plane, type and active Rules', () => {
    const aggregation = boxes();
    expect(aggregation.getOpenConnections()).toEqual([]);
    aggregation.placeFirstPart('A');
    const open = aggregation.getOpenConnections();
    expect(open).toHaveLength(2);
    expect(open[0]).toMatchObject({ partId: 0, connectionId: 0, type: 'socket' });
    expect(open[0].plane).toBe(aggregation.getParts()[0].connections[0].plane);
    expect(open[0].rules).toHaveLength(2);
  });

  it('finds placed Parts by ID after direct edits to the placed-Parts array', () => {
    const aggregation = seeded(true);
    expect(aggregation.getOpenConnectionsForPart(1).map(({ partId }) => partId)).toEqual([1]);
    const [root, child] = aggregation.getParts();
    const replacement = child.copy(true);
    replacement.resetPart(aggregation.rules);
    replacement.activeConnections = [...child.activeConnections];
    aggregation.aggregatedParts.splice(0, 2, replacement, root);
    expect(aggregation.getOpenConnectionsForPart(1)).toEqual(
      aggregation.getOpenConnections().filter(({ partId }) => partId === 1)
    );
    expect(aggregation.placePartAtConnection(1, 1, 'C', 0).value.parent).toBe(1);
    expect(replacement.children).toEqual([2]);
    aggregation.aggregatedParts = aggregation.aggregatedParts.filter(({ id }) => id !== 2);
    expect(aggregation.getOpenConnectionsForPart(2)).toEqual([]);
    expect(aggregation.getValidPlacementsAtParent('C', 0)).toHaveLength(2);
  });

  it('selects Rules by active rule index, not by the Rule active flag, in every scope', () => {
    const aggregation = seeded();
    const connection = aggregation.getParts()[0].connections[0];
    connection.activeRules = [5, 4];
    connection.rulesTable[5].active = false;
    const global = aggregation.getOpenConnections().filter((item) => item.partId === 0);
    expect(aggregation.getOpenConnectionsForPart(0)).toEqual(global);
    expect(global[0].rules).toEqual([connection.rulesTable[5], connection.rulesTable[4]]);
  });

  it('matches Part IDs exactly and leaves consumed connections closed', () => {
    const data = remapPartIds(seeded(true).toData(), [0, '42-beam']);
    const aggregation = Aggregation.fromData(data);
    const before = aggregation.toData();
    expect(aggregation.getOpenConnectionsForPart(0).map((item) => item.connectionId)).toEqual([0]);
    expect(aggregation.getOpenConnectionsForPart('42-beam')).toEqual(
      aggregation.getOpenConnections().filter((item) => item.partId === '42-beam')
    );
    for (const id of [42, '0', 'missing'])
      expect(aggregation.getOpenConnectionsForPart(id)).toEqual([]);
    expect(aggregation.toData()).toEqual(before);
  });

  it('returns fresh arrays that share the live Plane and Rule objects', () => {
    const aggregation = seeded();
    const part = aggregation.getParts()[0];
    part.connections[0].activeRules = [5, 4];
    const result = aggregation.getOpenConnectionsForPart(0);
    expect(result[0].plane).toBe(part.connections[0].plane);
    expect(result[0].rules[0]).toBe(part.connections[0].rulesTable[5]);
    result[0].rules.pop();
    result.pop();
    expect(part.connections[0].activeRules).toEqual([5, 4]);
    expect(part.connections[0].rulesTable).toHaveLength(6);
    expect(aggregation.getOpenConnectionsForPart(0)[0].rules).toHaveLength(2);
  });

  it('keeps a connection without active Rules open', () => {
    const aggregation = seeded();
    const part = aggregation.getParts()[0];
    part.connections[0].activeRules = [];
    expect(aggregation.getOpenConnectionsForPart(0)[0].rules).toEqual([]);
    expect(part.activeConnections).toEqual([0, 1]);
  });
});

describe('Aggregation placement queries', () => {
  it('describes each candidate by parent, connections, Rule, transform and preview Part', () => {
    const aggregation = boxes();
    expect(aggregation.getValidPlacementsForPart('A')).toEqual([]);
    aggregation.placeFirstPart('A');
    const placements = aggregation.getValidPlacementsForPart('A');
    expect(placements).toHaveLength(4);
    expect(placements[0]).toMatchObject({ parentPartId: 0, connectionId: 0, partName: 'A' });
    expect(placements[0].connectionBId).toBeTypeOf('number');
    expect(placements[0].ruleIndex).toBeTypeOf('number');
    expect(placements[0].transformedPart.transformation.elements).toEqual(
      placements[0].transform.elements
    );
  });

  it('returns the same candidates in order for Part, parent and connection scopes', () => {
    const aggregation = seeded(true);
    aggregation.getParts()[0].connections[0].activeRules = [5, 4, 2];
    const before = aggregation.toData();
    const all = aggregation.getValidPlacementsForPart('C');
    for (const part of aggregation.getParts()) {
      const parent = aggregation.getValidPlacementsAtParent('C', part.id);
      expect(placementSummary(parent)).toEqual(
        placementSummary(all.filter((item) => item.parentPartId === part.id))
      );
      for (const index of part.activeConnections) {
        const connection = aggregation.getValidPlacementsAtConnection('C', part.id, index);
        expect(placementSummary(connection)).toEqual(
          placementSummary(parent.filter((item) => item.connectionId === index))
        );
      }
    }
    expect(all.filter((item) => item.parentPartId === 0).map((item) => item.ruleIndex)).toEqual([
      5, 4,
    ]);
    expect(aggregation.toData()).toEqual(before);
  });

  it('checks only candidates in scope and builds each preview Part once, on first access', () => {
    const aggregation = seeded(true);
    const transform = vi.spyOn(aggregation.parts.C, 'transform');
    const collision = vi.spyOn(aggregation, '_checkCollision');
    const unrelatedRules = vi.fn(() => {
      throw new Error('Unrelated connection was inspected');
    });
    const unrelated = aggregation.getParts()[1].connections[1];
    Object.defineProperty(unrelated, 'rulesTable', { get: unrelatedRules, configurable: true });
    const placements = aggregation.getValidPlacementsAtConnection('C', 0, 0);
    expect(unrelatedRules).not.toHaveBeenCalled();
    expect(placements).toHaveLength(2);
    expect(collision).toHaveBeenCalledTimes(2);
    expect(transform).not.toHaveBeenCalled();
    const previews = placements.map((placement) => placement.transformedPart);
    expect(transform).toHaveBeenCalledTimes(2);
    expect(placements.map((placement) => placement.transformedPart)).toEqual(previews);
    expect(placements[0].transformedPart).toBe(previews[0]);
    expect(transform).toHaveBeenCalledTimes(2);
  });

  it('drops colliding candidates without changing connection state', () => {
    const aggregation = seeded();
    const before = aggregation.toData();
    vi.spyOn(aggregation, '_checkCollision').mockReturnValue(true);
    expect(aggregation.getValidPlacementsForPart('C')).toEqual([]);
    expect(aggregation.getValidPlacementsAtParent('C', 0)).toEqual([]);
    expect(aggregation.getValidPlacementsAtConnection('C', 0, 0)).toEqual([]);
    expect(aggregation.toData()).toEqual(before);
  });

  it('returns no candidates for unknown Parts, parents or connection indices', () => {
    const aggregation = seeded(true);
    expect(aggregation.getValidPlacementsForPart('unknown')).toEqual([]);
    expect(aggregation.getValidPlacementsAtParent('C', '0')).toEqual([]);
    expect(aggregation.getValidPlacementsAtParent('unknown', 0)).toEqual([]);
    for (const index of [1, -1, 99, undefined, null, '0'])
      expect(aggregation.getValidPlacementsAtConnection('C', 0, index)).toEqual([]);
    expect(aggregation.getValidPlacementsAtConnection('C', '0', 0)).toEqual([]);
  });
});
