/** WaspJS tests — Indexed rule tables: identical to Connection.generateRulesTable, built once per rules array. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Rule, RuleIndex } from '../index.js';
import { boxPart } from './helpers/parts.js';

const tables = (part) =>
  part.connections.map((connection) => [connection.rulesTable, connection.activeRules]);

describe('RuleIndex', () => {
  it('returns the rules of generateRulesTable, in order, with duplicates and holes skipped', () => {
    const shared = new Rule('A', 0, 'B', 1);
    const rules = [shared, new Rule('B', 0, 'A', 1), shared, new Rule('A', 1, 'A', 0)];
    rules[6] = new Rule('A', 0, 'A', 0);
    rules.push(new Rule('A', NaN, 'A', 0), new Rule('A', '0', 'A', 0));
    const index = new RuleIndex(rules);
    const part = boxPart('A');
    for (const connection of part.connections) {
      const direct = connection.copy();
      direct.generateRulesTable(rules);
      expect(index.rulesFor('A', connection.id)).toEqual(direct.rulesTable);
      connection.generateRulesTable(index);
      expect(connection.rulesTable).toEqual(direct.rulesTable);
      expect(connection.rulesTable[0]).toBe(direct.rulesTable[0]);
      expect(connection.activeRules).toEqual(direct.activeRules);
    }
    expect(index.rulesFor('A', 0)).toEqual([shared, shared, rules[6]]);
    expect(index.rulesFor('missing', 0)).toEqual([]);
    expect(index.hasRule('A', 0, 'B', 1)).toBe(true);
    expect(index.hasRule('B', 1, 'A', 0)).toBe(false);
  });

  it('resets a Part from an index exactly as from the rules array', () => {
    const rules = [new Rule('A', 1, 'A', 0), new Rule('A', 0, 'A', 1), new Rule('A', 1, 'A', 1)];
    const fromArray = boxPart('A');
    const fromIndex = boxPart('A');
    fromArray.resetPart(rules);
    fromIndex.resetPart(new RuleIndex(rules));
    expect(tables(fromIndex)).toEqual(tables(fromArray));
    expect(fromIndex.activeConnections).toEqual([0, 1]);
    // A Connection with its own table method still receives the caller's argument.
    const index = new RuleIndex(rules);
    const spy = vi.spyOn(fromIndex.connections[0], 'generateRulesTable');
    fromIndex.resetPart(index);
    expect(spy).toHaveBeenCalledWith(index);
  });

  it('is shared by Aggregations that share rules and rebuilt when rules change', () => {
    const rules = [new Rule('A', 1, 'A', 0)];
    const first = new Aggregation('first', [boxPart('A')], rules, 1);
    const copy = new Aggregation('copy', [boxPart('A')], rules, 1);
    expect(first.ruleIndex).toBe(copy.ruleIndex);
    expect(first.ruleIndex).toBe(first.ruleIndex);
    const built = first.ruleIndex;
    rules.push(new Rule('A', 0, 'A', 1));
    expect(first.ruleIndex).not.toBe(built);
    expect(first.ruleIndex.rulesFor('A', 0)).toEqual([rules[1]]);
    first.rules = [];
    expect(first.ruleIndex.rulesFor('A', 1)).toEqual([]);
  });

  it('is rebuilt when a rule is replaced in place, for placement and growth', () => {
    const rules = [new Rule('A', 1, 'A', 0)];
    const assembly = new Aggregation('swap', [boxPart('A')], rules, 1);
    assembly.collisionCheck = false;
    const built = assembly.ruleIndex;
    expect(assembly.ruleIndex).toBe(built);
    rules[0] = new Rule('A', 0, 'A', 1);
    expect(assembly.ruleIndex).not.toBe(built);
    expect(assembly.ruleIndex.rulesFor('A', 0)).toEqual([rules[0]]);
    expect(assembly.ruleIndex.rulesFor('A', 1)).toEqual([]);
    const first = assembly.placeFirstPart('A').value;
    expect(first.connections[0].rulesTable).toEqual([rules[0]]);
    expect(first.connections[1].rulesTable).toEqual([]);
    rules[0] = new Rule('A', 1, 'A', 0);
    expect(assembly.aggregateRandom(1).value.added).toBe(1);
    const grown = assembly.getParts()[1];
    expect(grown.connections[1].rulesTable).toEqual([rules[0]]);
    expect(grown.connections[0].rulesTable).toEqual([]);
  });

  it('builds placed rule tables from the index during placement and import', () => {
    const rules = [new Rule('A', 1, 'A', 0), new Rule('A', 1, 'A', 0), new Rule('A', 0, 'A', 1)];
    const assembly = new Aggregation('chain', [boxPart('A')], rules, 1);
    assembly.collisionCheck = false;
    assembly.placeFirstPart('A');
    const child = assembly.placePartAtConnection(0, 1, 'A', 0).value;
    const expected = boxPart('A');
    expected.resetPart(rules);
    expect(tables(child)).toEqual(tables(expected));
    const loaded = Aggregation.fromData(assembly.toData());
    expect(loaded.getParts()[1].connections[1].rulesTable.map((rule) => rule.toData())).toEqual(
      rules.slice(0, 2).map((rule) => rule.toData())
    );
  });

  it('reuses the index of a frozen rules array, also when frozen after the index was built', () => {
    const rule = new Rule('A', 1, 'A', 0);
    const frozen = Object.freeze([rule]);
    const assembly = new Aggregation('frozen', [boxPart('A')], frozen, 1);
    expect(assembly.ruleIndex).toBe(assembly.ruleIndex);
    expect(assembly.ruleIndex.rulesFor('A', 1)).toEqual([rule]);
    // A mutable array changed before it was frozen is rebuilt once, then reused.
    const rules = [rule];
    assembly.rules = rules;
    const built = assembly.ruleIndex;
    rules[0] = new Rule('A', 0, 'A', 1);
    Object.freeze(rules);
    const rebuilt = assembly.ruleIndex;
    expect(rebuilt).not.toBe(built);
    expect(rebuilt.rulesFor('A', 0)).toEqual([rules[0]]);
    expect(assembly.ruleIndex).toBe(rebuilt);
    const unchanged = [rule];
    assembly.rules = unchanged;
    const kept = assembly.ruleIndex;
    Object.freeze(unchanged);
    expect(assembly.ruleIndex).toBe(kept);
    // A new array gets its own index.
    assembly.rules = Object.freeze([...unchanged]);
    expect(assembly.ruleIndex).not.toBe(kept);
  });

  it('checks a mutable rules array once per growth batch and per staged edit', () => {
    const rules = [new Rule('A', 1, 'A', 0), new Rule('A', 0, 'A', 1)];
    const assembly = new Aggregation('batch', [boxPart('A')], rules, 1);
    assembly.collisionCheck = false;
    assembly.placeFirstPart('A');
    const access = vi.spyOn(Aggregation.prototype, 'ruleIndex', 'get');
    try {
      expect(assembly.aggregateRandom(5).value.added).toBe(5);
      expect(access).toHaveBeenCalledTimes(1);
      access.mockClear();
      const fragment = assembly.extractFragment([0, 1, 2]).value;
      expect(assembly.insertFragment(fragment).value.parts).toHaveLength(3);
      expect(access).toHaveBeenCalledTimes(1);
      access.mockClear();
      const roots = [0, 1, 2].map(() => ({ name: 'A' }));
      expect(assembly.placeParts(roots).value).toHaveLength(3);
      expect(access).toHaveBeenCalledTimes(1);
    } finally {
      access.mockRestore();
    }
  });
});
