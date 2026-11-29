/** WaspJS tests — seeded random growth, active Part types and growth progress results. */
import { describe, expect, it } from 'vitest';
import { Aggregation, Rule } from '../index.js';
import { clone } from './helpers/data.js';
import { boxPart } from './helpers/parts.js';
import { boxAssembly, corpusAggregation } from './helpers/aggregations.js';

describe('Aggregation random growth', () => {
  it('seeds and grows only with the active Part types until they are reset', () => {
    const aggregation = boxAssembly({ parts: [boxPart('A'), boxPart('B')] });
    aggregation.collisionCheck = true;
    aggregation.setActivePartTypes(['A']);
    expect(aggregation.addFirstPartToAggregation().value.name).toBe('A');
    for (let i = 0; i < 5; i++) aggregation.addPartToAggregation();
    expect(aggregation.getParts().length).toBeGreaterThan(1);
    expect(aggregation.getParts().every((part) => part.name === 'A')).toBe(true);
    aggregation.setActivePartTypes(null);
    expect(aggregation.activePartTypes).toBeNull();
  });

  it('records every random placement in the sequence graph', () => {
    const aggregation = corpusAggregation();
    aggregation.placeFirstPart('A');
    aggregation.aggregatedParts[0].activeConnections = [0];
    aggregation.aggregatedParts[0].connections[0].activeRules = [0];
    const placed = aggregation.addPartToAggregation().value;
    expect(placed).toMatchObject({ id: 1, parent: 0, connOnParent: 0 });
    expect(aggregation.graph.getEdges()).toEqual([[0, 1]]);
    const empty = new Aggregation('empty', [], [], 42);
    expect(empty.addPartToAggregation().value).toBeNull();
    expect(empty.graph.toData()).toEqual({});
  });

  it('keeps the Mulberry32 seed mapping and restarts the seed, not its cursor, on import', () => {
    const baseline = new Aggregation('seed', [], [], 42);
    expect(Array.from({ length: 4 }, () => baseline.randomFn())).toEqual([
      0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693,
    ]);
    const aggregation = corpusAggregation();
    aggregation.placeFirstPart('A');
    const first = aggregation.randomFn();
    aggregation.randomFn();
    const loaded = Aggregation.fromData(aggregation.toData());
    expect(loaded.randomFn()).toBe(first);
    expect(new Aggregation('seed', [], [], 42 + 2 ** 32).randomFn()).toBe(first);
    expect(aggregation.randomFn()).not.toBe(loaded.randomFn());
  });
});

describe('Aggregation.aggregateRandom', () => {
  it('reports requested and added counts and a machine-readable stop reason', () => {
    const aggregation = corpusAggregation();
    aggregation.placeFirstPart('C'); // C has no outgoing Rule: a deterministic dead end.
    const before = clone(aggregation.toData());
    expect(aggregation.aggregateRandom(2)).toMatchObject({
      value: { requested: 2, added: 0, completed: false, reason: 'no_valid_placement' },
      diagnostics: [{ severity: 'warning', code: 'no_valid_placement' }],
    });
    expect(aggregation.toData()).toEqual(before);
    expect(aggregation.aggregateRandom(0)).toEqual({
      value: { requested: 0, added: 0, completed: true, reason: null },
      diagnostics: [],
    });
  });

  it('skips rules whose Part or connection the base definitions lack', () => {
    const dangling = [new Rule('A', 1, 'A', 5), new Rule('A', 1, 'Z', 0)];
    const aggregation = new Aggregation('dangling', [boxPart('A')], [...dangling], 42);
    aggregation.collisionCheck = false;
    aggregation.placeFirstPart('A');
    expect(aggregation.aggregateRandom(1)).toMatchObject({
      value: { added: 0, reason: 'no_valid_placement' },
      diagnostics: [{ severity: 'warning', code: 'no_valid_placement' }],
    });
    const mixed = new Aggregation(
      'mixed',
      [boxPart('A')],
      [...dangling, new Rule('A', 1, 'A', 0)],
      42
    );
    mixed.collisionCheck = false;
    expect(mixed.aggregateRandom(4)).toMatchObject({ value: { added: 4, completed: true } });
  });

  it('reports an invalid count as an error', () => {
    expect(corpusAggregation().aggregateRandom(Infinity)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'invalid_count', path: 'count' }],
    });
  });
});
