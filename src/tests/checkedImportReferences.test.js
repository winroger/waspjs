/** Checked transport rejects malformed numeric tokens before permissive legacy readers. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Part, Rule, importAggregation } from '../index.js';
import reference from './fixtures/gh-aggregation-reference.json';
const clone = (value) => globalThis.structuredClone(value);
const rejected = [
  '0-invalid',
  '0.5',
  '1e0',
  '',
  ' ',
  ' 0',
  '0 ',
  '0\n',
  '0\t',
  '--0',
  'Infinity',
  '9007199254740993',
  -1,
  1.25,
  2 ** 53,
  1e21,
  null,
  false,
  {},
];
describe('checked numeric reference tokens', () => {
  it.each(rejected)(
    'rejects a malformed Rule connection %j without changing source data',
    (value) => {
      const data = clone(reference.full);
      data.rules[0].conn1 = value;
      const before = clone(data),
        result = importAggregation({ format: 'core', data });
      expect(result.value).toBeNull();
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'invalid_connection_id', path: 'data.rules[0].conn1' })
      );
      expect(data).toEqual(before);
    }
  );
  it.each(rejected)('rejects a malformed collider geometry index %j', (value) => {
    const data = clone(reference.full);
    data.parts[0].collider.valid_connections = [value];
    const before = clone(data),
      result = importAggregation({ format: 'core', data });
    expect(result.value).toBeNull();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'invalid_connection_id',
        path: 'data.parts[0].collider.valid_connections[0]',
      })
    );
    expect(data).toEqual(before);
  });
  it.each([0, '0', '+0', '00', '-0'])(
    'retains supported whole integer forms %j in Full/Light imports',
    (value) => {
      for (const variant of ['full', 'light']) {
        const data = clone(reference[variant]);
        data.rules[0].conn1 = value;
        data.parts[0].collider.valid_connections = [value];
        const before = clone(data),
          result = importAggregation({ format: 'core', data });
        expect(result.value).toBeInstanceOf(Aggregation);
        expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        expect(result.value.rules[0].connectionA === 0).toBe(true);
        expect(result.value.getBaseParts()[0].collider.validConnections[0] === 0).toBe(true);
        expect(data).toEqual(before);
      }
    }
  );
  it('collects malformed and dangling endpoints before calling a reconstructing reader', () => {
    const data = clone(reference.full);
    data.rules[0].conn1 = '0-invalid';
    data.rules[0].conn2 = 999;
    data.parts[0].collider.valid_connections = [999];
    const reader = vi.spyOn(Aggregation, 'fromData');
    try {
      const result = importAggregation({ format: 'core', data });
      expect(result.value).toBeNull();
      expect(reader).not.toHaveBeenCalled();
      expect(result.diagnostics.map((d) => d.path)).toEqual(
        expect.arrayContaining([
          'data.rules[0].conn1',
          'data.rules[0].conn2',
          'data.parts[0].collider.valid_connections[0]',
        ])
      );
    } finally {
      reader.mockRestore();
    }
  });
  it('checks active slots, parenting slots and serialized Connection IDs without coercing Part IDs', () => {
    const data = clone(reference.full),
      part = Object.values(data.aggregated_parts)[0];
    part.active_connections = ['0-invalid'];
    part.conn_on_parent = '0-invalid';
    data.parts[0].connections[0].id = '0-invalid';
    const result = importAggregation({ format: 'core', data });
    expect(result.value).toBeNull();
    expect(result.diagnostics.map((d) => d.path)).toEqual(
      expect.arrayContaining([
        'data.parts[0].connections[0].id',
        'data.aggregated_parts["0"].active_connections[0]',
        'data.aggregated_parts["0"].conn_on_parent',
      ])
    );
    const single = new Aggregation('text ID', reference.full.parts.map(Part.fromData), [], 42);
    single.placeFirstPart('A');
    const raw = single.toData(),
      record = raw.aggregated_parts[0];
    record.id = '42-beam';
    raw.aggregated_parts = { '42-beam': record };
    raw.aggregated_parts_sequence = ['42-beam'];
    raw.graph = {};
    expect(importAggregation({ format: 'core', data: raw }).value.getParts()[0].id).toBe('42-beam');
    // The legacy reader keeps its historical parsing contract; checked import is the strict boundary.
    expect(
      Rule.fromData({ part1: 'A', conn1: '0-invalid', part2: 'B', conn2: 1, active: true })
        .connectionA
    ).toBe(0);
  });
  it('rejects malformed compact slots without altering external definitions', () => {
    const data = clone(reference.compact),
      bases = reference.full.parts.map(Part.fromData);
    const before = bases.map((p) => p.toData()),
      ruleList = reference.full.rules.map(Rule.fromData);
    const firstId = Object.keys(data.parts)[0];
    data.parts[firstId].active_connections = ['0-invalid'];
    const result = importAggregation({
      format: 'compact',
      data,
      baseParts: bases,
      rules: ruleList,
    });
    expect(result.value).toBeNull();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'invalid_connection_id',
        path: `data.parts[${JSON.stringify(firstId)}].active_connections[0]`,
      })
    );
    expect(bases.map((p) => p.toData())).toEqual(before);
    data.parts[firstId].active_connections = ['0'];
    expect(
      importAggregation({ format: 'compact', data, baseParts: bases, rules: ruleList }).value
    ).toBeNull();
  });
});
