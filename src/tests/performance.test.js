/** WaspJS tests — Loose time bounds for large catalogs, rule sets and assemblies; guards against quadratic paths. */
import { describe, expect, it } from 'vitest';
import {
  Aggregation,
  Collider,
  Part,
  Rule,
  importAggregation,
  meshFromData,
  validateAggregationData,
} from '../index.js';
import { nextIdAfter } from '../core/transport/aggregationModel.js';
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
  it('reuses the rule index of a frozen million-rule array without an identity pass', () => {
    const rule = new Rule('P0', 1, 'P0', 0);
    const rules = Array.from({ length: 1000000 }, () => rule);
    const mutable = new Aggregation('mutable', [boxPart('P0')], rules, 1);
    const frozen = new Aggregation('frozen', [boxPart('P0')], Object.freeze([...rules]), 1);
    mutable.ruleIndex;
    frozen.ruleIndex;
    const access = (assembly) => () => {
      for (let i = 0; i < 300; i++) assembly.ruleIndex;
    };
    // Each mutable access compares every element; frozen accesses take microseconds.
    expect(elapsed(access(frozen)).ms).toBeLessThan(5);
    expect(elapsed(access(mutable)).ms).toBeGreaterThan(elapsed(access(frozen)).ms);
  });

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

  it('edits more placed Parts than a call takes arguments', () => {
    // Lightweight placed Parts: one shared triangle mesh, no connections or collider meshes.
    const mesh = meshFromData({
      vertices: [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
      faces: [[0, 1, 2]],
    });
    const collider = new Collider([]);
    const triangle = new Part('T', mesh, [], collider, [], 1);
    // Above the argument limit of a Vitest worker (about 300,000) and of browsers.
    const count = 500000;
    const assembly = new Aggregation('large', [triangle], [], 1);
    const parts = Array.from({ length: count }, (_, id) => {
      assembly.graph.addNode(id);
      return new Part('T', mesh, [], collider, [], 1, id);
    });
    assembly.aggregatedParts = parts;
    assembly.nextId = count;
    expect(assembly.removePartOnly(7).diagnostics).toEqual([]);
    expect(assembly.removePartFromAggregation(5).diagnostics).toEqual([]);
    expect(assembly.getParts()).toBe(parts);
    expect(parts).toHaveLength(count - 2);
    expect(assembly.graph.getNodes()).toHaveLength(count - 2);
  });

  it('continues loaded IDs after the largest of more IDs than a call takes arguments', () => {
    // Reloading this many Parts builds a mesh per Part, so the ID scan is checked alone.
    const parts = Array.from({ length: 500000 }, (_, index) => ({ id: index * 2 }));
    parts.push({ id: 'text' }, { id: Infinity });
    expect(nextIdAfter(parts)).toBe(999999);
    expect(nextIdAfter([{ id: 'a' }, { id: 'b' }])).toBe(2);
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
