/** WaspJS tests — Loose time bounds for large catalogs, rule sets and assemblies; guards against quadratic paths. */
import { describe, expect, it } from 'vitest';
import { Aggregation, Rule, importAggregation, validateAggregationData } from '../index.js';
import { boxPart } from './helpers/parts.js';

const elapsed = (action) => {
  const start = globalThis.performance.now();
  const value = action();
  return { value, ms: globalThis.performance.now() - start };
};

// 200 base definitions with two connections each, fully connected: 160,000 rules.
function catalog() {
  const parts = Array.from({ length: 200 }, (_, index) => boxPart(`P${index}`));
  const rules = [];
  for (const a of parts)
    for (const b of parts)
      for (const [ca, cb] of ['10', '01', '11', '00'])
        rules.push(new Rule(a.name, Number(ca), b.name, Number(cb)));
  return new Aggregation('catalog', parts, rules, 1);
}

describe('performance bounds', () => {
  it('validates and imports a large catalog in linear time', () => {
    const data = JSON.parse(JSON.stringify(catalog().toData()));
    expect(data.rules).toHaveLength(160000);
    const validation = elapsed(() => validateAggregationData(data));
    expect(validation.value).toEqual([]);
    expect(validation.ms).toBeLessThan(2000);
    const imported = elapsed(() => importAggregation({ format: 'core', data }));
    expect(imported.value.value).toBeInstanceOf(Aggregation);
    expect(imported.ms).toBeLessThan(4000);
  });

  it('places Parts without rescanning a large rule set', () => {
    const assembly = catalog();
    assembly.collisionCheck = false;
    const placed = elapsed(() => {
      let part = assembly.placeFirstPart('P0').value;
      for (let index = 1; index < 300; index++)
        part = assembly.placePartAtConnection(part.id, 1, `P${index % 200}`, 0).value;
      return part;
    });
    expect(placed.value.id).toBe(299);
    expect(placed.ms).toBeLessThan(2000);
  });

  it('queries collision-checked candidates on a long chain', () => {
    const assembly = new Aggregation(
      'chain',
      [boxPart('A')],
      [new Rule('A', 1, 'A', 0), new Rule('A', 1, 'A', 1), new Rule('A', 0, 'A', 0)],
      1
    );
    assembly.collisionCheck = false;
    let part = assembly.placeFirstPart('A').value;
    for (let index = 1; index < 500; index++)
      part = assembly.placePartAtConnection(part.id, 1, 'A', 0).value;
    assembly.collisionCheck = true;
    const query = elapsed(() => assembly.getValidPlacementsForPart('A'));
    expect(query.value.length).toBeGreaterThan(0);
    expect(query.ms).toBeLessThan(1500);
    const report = elapsed(() => assembly.getCollisionReport());
    expect(report.ms).toBeLessThan(3000);
    const contacts = elapsed(() => assembly.getConnectionContacts());
    expect(contacts.ms).toBeLessThan(500);
  });
});
