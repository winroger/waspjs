/** Producer/import workflows and source preservation; existing native fixtures are replays. */
import { describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import {
  Aggregation,
  Part,
  Rule,
  Field,
  PartCatalog,
  createAdvancedPart,
  preflightDataset,
  importAggregation,
  loadAggregation,
} from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';
import reference from './fixtures/gh-aggregation-reference.json';
import fieldReference from './fixtures/gh-field-reference.json';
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
const field = () => Field.fromData(fieldReference.growth.field);
function advanced() {
  const geometry = new T.Mesh(new T.BoxGeometry(1, 1, 1));
  return createAdvancedPart({
    name: 'Advanced',
    geometry,
    collider: geometry,
    additionalCollider: geometry,
  }).value;
}
describe('runtime dataset producer preflight', () => {
  it('collects invalid Parts and malformed Rule endpoints without dereferencing failed prerequisites', () => {
    const parts = [null],
      rule = new Rule(undefined, 0, 'A', 0);
    const before = { ...rule };
    const result = preflightDataset({ parts, rules: [rule] });
    expect(result.value).toBeNull();
    expect(errors(result).map((d) => d.path)).toEqual([
      'parts[0]',
      'rules[0].partA',
      'rules[0].partB',
    ]);
    expect(parts).toEqual([null]);
    expect({ ...rule }).toEqual(before);
  });
  it('returns only independent counts, without constructing/copying or changing owners', () => {
    const parts = bases(),
      ruleList = rules();
    const before = parts.map((p) => p.toData());
    const copy = vi.spyOn(parts[0], 'copy'),
      transport = vi.spyOn(parts[0], 'toData');
    const meshCopy = vi.spyOn(parts[0].geo, 'clone');
    const result = preflightDataset({ parts, rules: ruleList });
    expect(errors(result)).toEqual([]);
    expect(result.value).toEqual({
      partCount: parts.length,
      ruleCount: ruleList.length,
      fieldCount: 0,
    });
    expect(copy).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(meshCopy).not.toHaveBeenCalled();
    transport.mockRestore();
    expect(parts.map((p) => p.toData())).toEqual(before);
  });
  it('composes independent geometry, owner, reference and name errors with record paths', () => {
    const parts = bases();
    parts[0].name = 'bad_name';
    parts[0].geo.geometry.attributes.position.setX(0, NaN);
    parts[1].connections[0].id = 40;
    const ruleList = [new Rule('missing', 0, 'alsoMissing', 5)];
    const result = preflightDataset({ parts, rules: ruleList });
    expect(result.value).toBeNull();
    const paths = errors(result).map((d) => d.path);
    expect(paths).toContain('parts[0].name');
    expect(paths).toContain('parts[1].connections[0]');
    expect(paths).toContain('rules[0].partA');
    expect(paths).toContain('rules[0].partB');
    expect(Number.isNaN(parts[0].geo.geometry.attributes.position.getX(0))).toBe(true);
    expect(parts[1].connections[0].id).toBe(40);
  });
  it('detects duplicate Part/Field names and ambiguous rule endpoints', () => {
    const parts = bases();
    parts.push(parts[0]);
    const f = field();
    const result = preflightDataset({ parts, rules: rules(), fields: [f, f] });
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('duplicate_name');
    expect(codes(result)).toContain('unknown_or_ambiguous_part');
  });
  it('uses named channels and creator Field limits, without changing templates', () => {
    const parts = [Part.fromData(fieldReference.growth.base)],
      f = field();
    parts[0].field = f.name;
    const snapshot = f.toData();
    expect(preflightDataset({ parts, fields: [f] }).value.fieldCount).toBe(1);
    expect(codes(preflightDataset({ parts, fields: [f], maxFieldSamples: 1 }))).toContain(
      'sample_limit_exceeded'
    );
    parts[0].field = 'missing';
    expect(codes(preflightDataset({ parts, fields: [f] }))).toContain('unknown_field');
    expect(f.toData()).toEqual(snapshot);
  });
  it('warns for an unpopulated but transportable named grid', () => {
    const f = field();
    f.vals = [];
    const result = preflightDataset({ parts: bases(), fields: [f] });
    expect(result.value).not.toBeNull();
    expect(codes(result)).toContain('unpopulated_field');
  });
  it('validates current inventory instead of stale initial amounts', () => {
    const parts = bases(),
      c = new PartCatalog(
        parts.map((p) => p.name),
        parts.map(() => 3)
      );
    c.update(parts[0].name, -1);
    expect(preflightDataset({ parts, catalog: c }).value).not.toBeNull();
    c.dict[parts[0].name] = -1;
    const result = preflightDataset({ parts, catalog: c });
    expect(codes(result)).toContain('invalid_catalog_stock');
    expect(result.diagnostics.find((d) => d.code === 'invalid_catalog_stock').path).toBe(
      'catalog.dict'
    );
  });
  it('collects unknown inventory and unsupported Field/catalog/mode combinations', () => {
    const result = preflightDataset({
      parts: bases(),
      fields: [field()],
      mode: 1,
      catalog: new PartCatalog(['missing'], [2]),
    });
    expect(result.value).toBeNull();
    for (const code of [
      'unknown_part',
      'unsupported_field_catalog',
      'unsupported_field_mode',
      'unsupported_catalog_mode',
    ])
      expect(codes(result)).toContain(code);
  });
  it('checks the supported AdvancedPart subset and public edits without copying geometry', () => {
    const part = advanced();
    expect(preflightDataset({ parts: [part], mode: 1 }).value).not.toBeNull();
    part.supports = [1];
    part.hierarchyLevel = 1;
    const result = preflightDataset({ parts: [part], mode: 1 });
    expect(codes(result)).toContain('unsupported_feature');
    expect(codes(result)).toContain('unsupported_hierarchy');
    expect(part.supports).toEqual([1]);
  });
  it('rejects raw records, sparse lists and malformed collection/option inputs', () => {
    for (const options of [
      { parts: [bases()[0].toData()] },
      { parts: new Array(1) },
      { parts: bases(), rules: new Array(1) },
      { parts: bases(), fields: [field().toData()] },
      { parts: bases(), fields: null },
      { parts: bases(), rules: null },
      { parts: bases(), catalog: {} },
      { parts: [] },
      { parts: bases(), mode: 2 },
      { parts: bases(), maxFieldSamples: null },
    ]) {
      expect(preflightDataset(options).value).toBeNull();
    }
    for (const operation of [preflightDataset, importAggregation]) {
      for (const options of [null, undefined, [], 1]) expect(operation(options).value).toBeNull();
      expect(codes(operation({ unexpected: true }))).toContain('unsupported_option');
    }
  });
  it('checks edited attributes and finite computed model extents', () => {
    const parts = bases();
    parts[0].attributes = [
      {
        class_type: 'Attribute',
        name: 'raw',
        transformable: false,
        values: [{ type: 'RhinoCommonObject', valid: true, value: 'native' }],
      },
    ];
    parts[1].center.x = Infinity;
    const result = preflightDataset({ parts });
    expect(codes(result)).toContain('unsupported_attribute');
    expect(codes(result)).toContain('invalid_extent');
    expect(parts[0].attributes[0].values).toHaveLength(1);
    expect(parts[1].center.x).toBe(Infinity);
  });
});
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
    'rejects malformed checked rule flag %j without coercing legacy readers',
    (active) => {
      const raw = source().toData();
      raw.rules[0].active = active;
      const before = clone(raw);
      const result = importAggregation({ format: 'core', data: raw });
      expect(result.value).toBeNull();
      expect(errors(result)).toContainEqual(
        expect.objectContaining({ code: 'invalid_active', path: 'data.rules[0].active' })
      );
      expect(Rule.fromData(raw.rules[0]).active).toEqual(active);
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
  it('imports a checked-in real GH example with its scalar Field and no repair', () => {
    const result = importAggregation({ format: 'core', data: corner });
    expect(errors(result)).toEqual([]);
    expect(result.value.getFields()).toHaveLength(1);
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
    expect(preflightDataset({ parts: result.value.getBaseParts() }).value).toBeNull();
  });
  it('imports empty core assemblies and empty serialized inventory', () => {
    const raw = json(new Aggregation('empty', [], [], 42, 0, new PartCatalog([], [])).toData());
    expect(importAggregation({ format: 'core', data: raw }).value.getParts()).toEqual([]);
  });
  it('preserves scalar Field/catalog metadata and does not apply creator sample caps', () => {
    const f = field();
    f._extraData = { vendor: [1] };
    const base = Part.fromData(fieldReference.growth.base);
    base.field = 'legacySingleChannel';
    const raw = json(
      new Aggregation(
        'field',
        [base],
        fieldReference.growth.rules.map(Rule.fromData),
        42,
        0,
        null,
        [f]
      ).toData()
    );
    const result = importAggregation({ format: 'core', data: raw });
    expect(errors(result)).toEqual([]);
    expect(result.value.getFields()[0].toData().vendor).toEqual([1]);
    expect(preflightDataset({ parts: [base], fields: [f], maxFieldSamples: 1 }).value).toBeNull();
    const inventory = json(source(1).toData());
    inventory.catalog = {
      parts: ['A'],
      amounts: [1.5],
      is_limited: false,
      is_adaptive: true,
      vendor: { keep: true },
    };
    expect(
      importAggregation({ format: 'core', data: inventory }).value.toData().catalog.vendor
    ).toEqual({ keep: true });
  });
  it('continues scalar growth after checked Full/Light imports', () => {
    const a = new Aggregation(
      'field',
      [Part.fromData(fieldReference.growth.base)],
      fieldReference.growth.rules.map(Rule.fromData),
      42,
      0,
      null,
      [field()]
    );
    expect(a.aggregateField(2).value.completed).toBe(true);
    for (const full of [true, false]) {
      const result = importAggregation({ format: 'core', data: json(a.toData(full)) });
      expect(errors(result)).toEqual([]);
      expect(result.value.aggregateField(1).value.completed).toBe(true);
      expect(result.value.getParts()).toHaveLength(3);
    }
  });
  it('reports native omission and unretained model metadata without modifying the source', () => {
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
    expect(codes(result)).toContain('unretained_metadata');
    expect(result.value.getBaseParts()[0].attributes[0].values).toEqual([]);
    expect(raw).toEqual(before);
    expect(result.diagnostics.find((d) => d.code === 'native_value_omitted').path).toBe(
      'data.parts[0].attributes[0].values[0]'
    );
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
    expect(codes(result)).toContain('import_failed');
    expect(raw).toEqual(before);
  });
  it('rejects unsupported semantics without Atlas-style mode/Field rewriting', () => {
    const raw = json(source(1).toData());
    raw.mode = 3;
    raw.global_constraints = [{ unsupported: true }];
    raw.parts[0].sub_parts = [clone(raw.parts[0])];
    const before = clone(raw),
      result = importAggregation({ format: 'core', data: raw });
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('unsupported_mode');
    expect(codes(result)).toContain('unsupported_constraint');
    expect(raw).toEqual(before);
  });
  it('rejects unsafe mesh conversion and tensors instead of creating nonfinite buffers', () => {
    const raw = json(source(1).toData());
    raw.parts[0].geometry.vertices[0][0] = 1e100;
    expect(codes(importAggregation({ format: 'core', data: raw }))).toContain('invalid_vertex');
    const f = field().toData();
    f.values = f.values.map(() => [1, 0, 0]);
    raw.field = [f];
    expect(codes(importAggregation({ format: 'core', data: raw }))).toContain('invalid_scalar');
  });
  it('requires explicit formats and does not fall back or ignore format-specific options', () => {
    const raw = json(source(1).toData());
    for (const format of [undefined, 'full', 'auto', 'unknown'])
      expect(codes(importAggregation({ format, data: raw }))).toContain('invalid_format');
    expect(codes(importAggregation({ format: 'core', data: reference.compact }))).toContain(
      'format_mismatch'
    );
    expect(
      codes(importAggregation({ format: 'compact', data: raw, baseParts: bases(), rules: rules() }))
    ).toContain('format_mismatch');
    expect(codes(importAggregation({ format: 'core', data: raw, seed: 42 }))).toContain(
      'unsupported_option'
    );
    for (const data of [null, [], 'file.json', { ...raw, cycle: null }]) {
      if (data?.cycle === null) data.cycle = data;
      expect(importAggregation({ format: 'core', data }).value).toBeNull();
    }
  });
  it('checks AdvancedPart inline and Light imports without expanding constraint support', () => {
    const a = new Aggregation('advanced', [advanced()], [], 42, 1);
    a.placeFirstPart('Advanced');
    for (const full of [true, false])
      expect(
        importAggregation({ format: 'core', data: json(a.toData(full)) }).value.getParts()[0]
          .additionalCollider
      ).not.toBeNull();
  });
});
describe('compact explicit reconstruction', () => {
  it('replays native compact records while preserving external bases/rules and exact IDs', () => {
    const parts = bases(),
      ruleList = rules(),
      raw = clone(reference.compact);
    const before = parts.map((p) => p.toData()),
      sourceBefore = clone(raw);
    const result = importAggregation({
      format: 'compact',
      data: raw,
      baseParts: parts,
      rules: ruleList,
      seed: 42,
    });
    expect(errors(result)).toEqual([]);
    expect(result.value.toFileData()).toEqual(
      loadAggregation(raw, bases(), rules(), 42).value.toFileData()
    );
    expect(raw).toEqual(sourceBefore);
    expect(parts.map((p) => p.toData())).toEqual(before);
  });
  it('retains arbitrary supported string IDs without renumbering', () => {
    const raw = source(1).toFileData(),
      part = raw.parts[0];
    raw.parts = Object.fromEntries([['__proto__', part]]);
    const result = importAggregation({
      format: 'compact',
      data: raw,
      baseParts: bases(),
      rules: rules(),
    });
    expect(errors(result)).toEqual([]);
    expect(result.value.getParts()[0].id).toBe('__proto__');
  });
  it('requires external references and preserves them when later reconstruction fails', () => {
    const raw = clone(reference.compact);
    expect(importAggregation({ format: 'compact', data: raw }).value).toBeNull();
    const parts = bases(),
      before = parts.map((p) => p.toData());
    const first = Object.values(raw.parts)[0];
    first.parent = 999;
    const result = importAggregation({
      format: 'compact',
      data: raw,
      baseParts: parts,
      rules: rules(),
    });
    expect(result.value).toBeNull();
    expect(parts.map((p) => p.toData())).toEqual(before);
  });
  it('collects compact missing-base, constraint and transform errors per record', () => {
    const raw = clone(reference.compact),
      entries = Object.values(raw.parts);
    entries[0].name = 'missing';
    entries[0].is_constrained = true;
    entries[1].transform.M00 = -1;
    const result = importAggregation({
      format: 'compact',
      data: raw,
      baseParts: bases(),
      rules: rules(),
    });
    for (const code of ['missing_base', 'unsupported_constraint', 'invalid_transform'])
      expect(codes(result)).toContain(code);
    expect(errors(result).every((d) => d.path.startsWith('data.parts'))).toBe(true);
  });
  it('returns checked compact-load diagnostics while preserving valid model results', () => {
    expect(loadAggregation(reference.compact, bases(), rules(), 42).value).toBeInstanceOf(
      Aggregation
    );
    const result = loadAggregation(reference.compact, [], rules());
    expect(result.value).toBeNull();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'missing_base', path: expect.stringContaining('name') })
    );
  });
});
