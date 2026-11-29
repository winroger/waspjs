/** Checked Full/Light import and source preservation; existing native fixtures are replays. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Part, Rule, importAggregation } from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';
import reference from './fixtures/gh-aggregation-reference.json';
import corner from './fixtures/examples/example_corner/aggregation.json';
const clone = (value) => globalThis.structuredClone(value);
const json = (value) => JSON.parse(JSON.stringify(value));
const bases = () => corpus.parts.map((p) => Part.fromData(clone(p)));
const rules = () => corpus.rules.map(Rule.fromData);
const codes = (result) => result.diagnostics.map((d) => d.code);
const errors = (result) => result.diagnostics.filter((d) => d.severity === 'error');
function source(size = 2) {
  const a = new Aggregation('producer', bases(), rules(), 42);
  a.placeFirstPart('A');
  if (size > 1) a.placePartAtConnection(0, 0, 'B', 1);
  return a;
}
describe('checked explicit aggregation import', () => {
  it.each([undefined, null, true, false])(
    'normalizes rule flag %s without changing endpoints or source',
    (active) => {
      for (const full of [true, false]) {
        const raw = source().toData(full);
        for (const rule of raw.rules) {
          if (active === undefined) delete rule.active;
          else rule.active = active;
        }
        const before = clone(raw),
          expected = active ?? true;
        const direct = Rule.fromData(raw.rules[0]);
        expect(direct.active).toBe(expected);
        expect(direct.partB).toBe(raw.rules[0].part2);
        const result = importAggregation({ format: 'core', data: raw });
        expect(result.diagnostics).toEqual([]);
        expect(result.value.rules.every((rule) => rule.active === expected)).toBe(true);
        for (const data of [result.value.toData(full), json(result.value.toData(full))]) {
          const again = importAggregation({ format: 'core', data });
          expect(again.diagnostics).toEqual([]);
          expect(again.value.rules.map((r) => r.toData())).toEqual(
            result.value.rules.map((r) => r.toData())
          );
        }
        // The stored flag does not gate usable connection rule tables.
        expect(result.value.placePartAtConnection(1, 0, 'B', 1).value !== null).toBe(true);
        expect(raw).toEqual(before);
      }
    }
  );
  it.each([0, 1, 'false', [], {}])(
    'rejects malformed checked rule flag %j without coercing it',
    (active) => {
      const raw = source().toData();
      raw.rules[0].active = active;
      const before = clone(raw);
      const result = importAggregation({ format: 'core', data: raw });
      expect(result.value).toBeNull();
      expect(errors(result)).toContainEqual(
        expect.objectContaining({ code: 'invalid_active', path: 'data.rules[0].active' })
      );
      expect(() => Rule.fromData(raw.rules[0])).toThrow(/boolean active/);
      expect(raw).toEqual(before);
    }
  );
  it.each([true, false])(
    'imports core geometry variant %s with continuation and preserved source/envelope/graph metadata',
    (full) => {
      const a = source(),
        raw = json(a.toData(full));
      raw.vendor = { keep: [1] };
      raw.graph[0][1].vendor = { edge: 1 };
      const before = clone(raw),
        result = importAggregation({ format: 'core', data: raw });
      expect(errors(result)).toEqual([]);
      expect(result.value).toBeInstanceOf(Aggregation);
      expect(result.value.toData().vendor).toEqual(raw.vendor);
      expect(result.value.toData().graph[0][1].vendor).toEqual({ edge: 1 });
      const b = result.value;
      const choices = b.getValidPlacementsAtConnection('B', 1, 0);
      expect(choices.length).toBeGreaterThan(0);
      expect(
        b.placePartAtConnection(1, 0, choices[0].partName, choices[0].connectionBId).value !== null
      ).toBe(true);
      expect(raw).toEqual(before);
    }
  );
  it.each(['full', 'light'])('replays native %s aggregation records', (variant) => {
    const raw = clone(reference[variant]),
      result = importAggregation({ format: 'core', data: raw });
    expect(errors(result)).toEqual([]);
    expect(result.value.getParts().map((p) => p.id)).toEqual(
      reference[variant].aggregated_parts_sequence
    );
  });
  it('imports a checked-in real GH example and keeps its scalar Field without repair', () => {
    const result = importAggregation({ format: 'core', data: corner });
    expect(errors(result)).toEqual([]);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'feature_not_supported', path: 'data.field' })
    );
    expect(result.value.toData().field).toEqual(corner.field);
    expect(result.value.getBaseParts()[0].name).toBe(corner.parts[0].name);
    expect(result.value.toData().mode).toBe(corner.mode);
  });
  it('retains legacy names, empty colliders and dictionary base/rule collections on import', () => {
    const raw = json(source(1).toData());
    raw.parts = { legacy: raw.parts[0] };
    const p = raw.parts.legacy;
    p.name = 'legacy_name with spaces';
    p.collider.geometry = [];
    raw.aggregated_parts = {};
    raw.aggregated_parts_sequence = [];
    raw.graph = {};
    raw.rules = {};
    const result = importAggregation({ format: 'core', data: raw });
    expect(errors(result)).toEqual([]);
    expect(result.value.getBaseParts()[0].name).toBe(p.name);
  });
  it('imports empty core assemblies without diagnostics', () => {
    const raw = json(new Aggregation('empty', [], [], 42).toData());
    expect(importAggregation({ format: 'core', data: raw })).toMatchObject({ diagnostics: [] });
    expect(importAggregation({ format: 'core', data: raw }).value.getParts()).toEqual([]);
  });
  it('reports native omission, keeps unknown model keys and leaves the source unchanged', () => {
    const raw = json(source(1).toData());
    raw.parts[0].vendor = { raw: [1] };
    raw.parts[0].connections[0].vendor = 'connection';
    raw.rules[0].vendor = 'rule';
    raw.parts[0].attributes = [
      {
        class_type: 'Attribute',
        name: 'native',
        transformable: false,
        values: [{ type: 'RhinoCommonObject', valid: true, value: 'native' }],
      },
    ];
    const before = clone(raw),
      result = importAggregation({ format: 'core', data: raw });
    expect(errors(result)).toEqual([]);
    expect(codes(result)).toContain('native_value_omitted');
    expect(codes(result)).not.toContain('unretained_metadata');
    const written = result.value.toData();
    expect(written.parts[0].vendor).toEqual({ raw: [1] });
    expect(written.parts[0].connections[0].vendor).toBe('connection');
    expect(written.rules[0].vendor).toBe('rule');
    expect(result.value.getBaseParts()[0].attributes[0].values).toEqual([]);
    expect(raw).toEqual(before);
    expect(result.diagnostics.find((d) => d.code === 'native_value_omitted').path).toBe(
      'data.parts[0].attributes[0].values[0]'
    );
  });
  it('warns about attributes without class_type and writes the marker', () => {
    const raw = json(source(1).toData());
    raw.parts[0].attributes = [{ name: 'wasp.catalog', values: [], transformable: false }];
    const result = importAggregation({ format: 'core', data: raw });
    expect(errors(result)).toEqual([]);
    expect(result.diagnostics.find((d) => d.code === 'missing_class_type').path).toBe(
      'data.parts[0].attributes[0].class_type'
    );
    expect(result.value.toData().parts[0].attributes[0].class_type).toBe('Attribute');
    raw.parts[0].attributes = [{ namespace: 'wasp.studio.catalog', label: 'Pipe' }];
    const legacy = importAggregation({ format: 'core', data: raw });
    expect(legacy.value).toBeNull();
    expect(errors(legacy).map((d) => [d.code, d.path])).toContainEqual([
      'invalid_attribute',
      'data.parts[0].attributes[0]',
    ]);
  });
  it('collects independent serialized record/reference errors before invoking the reader', () => {
    const raw = json(source().toData());
    raw.parts[0].geometry.faces[0][0] = 9999;
    raw.parts[1].connections[0].plane.xaxis = [0, 0, 0];
    raw.rules[0].part1 = 'missing';
    raw.coll_check = 'yes';
    const before = clone(raw),
      reader = vi.spyOn(Aggregation, 'fromData');
    const result = importAggregation({ format: 'core', data: raw });
    expect(result.value).toBeNull();
    expect(reader).not.toHaveBeenCalled();
    reader.mockRestore();
    const paths = errors(result).map((d) => d.path);
    expect(paths).toContain('data.parts[0].geometry.faces[0]');
    expect(paths).toContain('data.parts[1].connections[0].plane');
    expect(paths).toContain('data.rules[0].part1');
    expect(paths).toContain('data.coll_check');
    expect(raw).toEqual(before);
  });
  it('rejects duplicate names instead of silently collapsing base definitions', () => {
    const raw = json(source(1).toData());
    raw.parts.push(clone(raw.parts[0]));
    expect(codes(importAggregation({ format: 'core', data: raw }))).toContain('duplicate_name');
  });
  it('keeps reconstructed graph/parent integrity checks and returns no partial model', () => {
    const raw = json(source().toData());
    raw.aggregated_parts[1].parent = 999;
    const before = clone(raw),
      result = importAggregation({ format: 'core', data: raw });
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('invalid_parent');
    expect(raw).toEqual(before);
  });
  it('keeps unsupported semantics with warnings instead of Atlas-style mode/Field rewriting', () => {
    const raw = json(source(1).toData());
    raw.mode = 3;
    raw.global_constraints = [{ unsupported: true }];
    raw.parts[0].sub_parts = [clone(raw.parts[0])];
    const before = clone(raw),
      result = importAggregation({ format: 'core', data: raw });
    expect(errors(result)).toEqual([]);
    expect(codes(result)).toEqual(['feature_not_supported', 'feature_not_supported']);
    const out = result.value.toData();
    expect(out.mode).toBe(3);
    expect(out.global_constraints).toEqual(raw.global_constraints);
    expect(out.parts[0].sub_parts).toEqual(raw.parts[0].sub_parts);
    expect(raw).toEqual(before);
  });
  it('rejects unsafe mesh conversion instead of creating nonfinite buffers', () => {
    const raw = json(source(1).toData());
    raw.parts[0].geometry.vertices[0][0] = 1e100;
    expect(codes(importAggregation({ format: 'core', data: raw }))).toContain('invalid_vertex');
  });
  it('requires explicit formats and does not fall back or ignore format-specific options', () => {
    const raw = json(source(1).toData());
    for (const format of [undefined, 'full', 'auto', 'unknown'])
      expect(codes(importAggregation({ format, data: raw }))).toContain('invalid_format');
    expect(codes(importAggregation({ format: 'core', data: reference.compact }))).toContain(
      'format_mismatch'
    );
    // Compact Save/Load is rejected, also together with compact-only options.
    expect(importAggregation({ format: 'compact', data: reference.compact })).toEqual({
      value: null,
      diagnostics: [expect.objectContaining({ severity: 'error', code: 'unsupported_format' })],
    });
    expect(
      codes(importAggregation({ format: 'compact', data: reference.compact, baseParts: [] }))
    ).toEqual(['unsupported_option', 'unsupported_format']);
    expect(codes(importAggregation({ format: 'core', data: raw, seed: 42 }))).toContain(
      'unsupported_option'
    );
    for (const data of [null, [], 'file.json', { ...raw, cycle: null }]) {
      if (data?.cycle === null) data.cycle = data;
      expect(importAggregation({ format: 'core', data }).value).toBeNull();
    }
  });
});
