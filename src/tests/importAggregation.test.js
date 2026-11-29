/** WaspJS tests — checked Full/Light core import, diagnostics and kept GH records. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Part, Rule, generateRules, importAggregation } from '../index.js';
import reference from './fixtures/gh-aggregation-reference.json';
import corner from './fixtures/examples/example_corner/aggregation.json';
import advancedReference from './fixtures/gh-advanced-part-reference.json';
import catalogReference from './fixtures/gh-catalog-reference.json';
import fieldReference from './fixtures/gh-field-reference.json';
import smartReference from './fixtures/gh-smart-attribute-reference.json';
import { clone, expectNumeric, json, thrown, withoutPlaneZ } from './helpers/data.js';
import { corpusAggregation, corpusChain } from './helpers/aggregations.js';

const codes = (result) => result.diagnostics.map((diagnostic) => diagnostic.code);
const errors = (result) =>
  result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
const importCore = (data) => importAggregation({ format: 'core', data });

describe('Workflow operation results', () => {
  it.each([
    ['importAggregation', importAggregation],
    ['generateRules', generateRules],
  ])('%s reports a missing options object as null plus error diagnostics', (_name, operation) => {
    const result = operation();
    expect(result.value).toBeNull();
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          code: expect.any(String),
          path: expect.any(String),
          message: expect.any(String),
        }),
      ])
    );
  });

  it('throws unexpected reader errors instead of diagnosing them', () => {
    const data = corpusAggregation().toData();
    const bug = Object.assign(new Error('unexpected implementation failure'), { code: 'HOST_BUG' });
    const reader = vi.spyOn(Aggregation, 'fromData').mockImplementation(() => {
      throw bug;
    });
    try {
      expect(() => importCore(data)).toThrow(bug);
    } finally {
      reader.mockRestore();
    }
  });
});

describe('importAggregation of core data', () => {
  it.each(['full', 'light'])('replays native GH %s aggregation records', (variant) => {
    const result = importCore(clone(reference[variant]));
    expect(errors(result)).toEqual([]);
    expect(result.value.getParts().map((part) => part.id)).toEqual(
      reference[variant].aggregated_parts_sequence
    );
  });

  it('imports empty core assemblies without diagnostics', () => {
    const raw = json(new Aggregation('empty', [], [], 42).toData());
    const result = importCore(raw);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.getParts()).toEqual([]);
  });

  it.each([true, false])(
    'imports Full=%s data that continues placing and keeps envelope and graph metadata',
    (full) => {
      const raw = json(corpusChain(2).toData(full));
      raw.vendor = { keep: [1] };
      raw.graph[0][1].vendor = { edge: 1 };
      const before = clone(raw);
      const result = importCore(raw);
      expect(errors(result)).toEqual([]);
      expect(result.value).toBeInstanceOf(Aggregation);
      expect(result.value.toData().vendor).toEqual(raw.vendor);
      expect(result.value.toData().graph[0][1].vendor).toEqual({ edge: 1 });
      const choices = result.value.getValidPlacementsAtConnection('B', 1, 0);
      expect(choices.length).toBeGreaterThan(0);
      const placed = result.value.placePartAtConnection(
        1,
        0,
        choices[0].partName,
        choices[0].connectionBId
      );
      expect(placed.value).not.toBeNull();
      expect(raw).toEqual(before);
    }
  );

  it('keeps legacy names, empty colliders and dictionary Part and Rule collections', () => {
    const raw = json(corpusChain(1).toData());
    raw.parts = { legacy: raw.parts[0] };
    const part = raw.parts.legacy;
    part.name = 'legacy_name with spaces';
    part.collider.geometry = [];
    raw.aggregated_parts = {};
    raw.aggregated_parts_sequence = [];
    raw.graph = {};
    raw.rules = {};
    const result = importCore(raw);
    expect(errors(result)).toEqual([]);
    expect(result.value.getBaseParts()[0].name).toBe(part.name);
  });

  it('reports omitted native values and keeps unknown model keys without changing the input', () => {
    const raw = json(corpusChain(1).toData());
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
    const before = clone(raw);
    const result = importCore(raw);
    expect(errors(result)).toEqual([]);
    expect(codes(result)).not.toContain('unretained_metadata');
    expect(result.diagnostics.find((item) => item.code === 'native_value_omitted').path).toBe(
      'data.parts[0].attributes[0].values[0]'
    );
    const written = result.value.toData();
    expect(written.parts[0].vendor).toEqual({ raw: [1] });
    expect(written.parts[0].connections[0].vendor).toBe('connection');
    expect(written.rules[0].vendor).toBe('rule');
    expect(result.value.getBaseParts()[0].attributes[0].values).toEqual([]);
    expect(raw).toEqual(before);
  });

  it('warns about an attribute without class_type and rejects non-Attribute entries', () => {
    const raw = json(corpusChain(1).toData());
    raw.parts[0].attributes = [{ name: 'wasp.catalog', values: [], transformable: false }];
    const result = importCore(raw);
    expect(errors(result)).toEqual([]);
    expect(result.diagnostics.find((item) => item.code === 'missing_class_type').path).toBe(
      'data.parts[0].attributes[0].class_type'
    );
    expect(result.value.toData().parts[0].attributes[0].class_type).toBe('Attribute');
    raw.parts[0].attributes = [{ namespace: 'wasp.studio.catalog', label: 'Pipe' }];
    const legacy = importCore(raw);
    expect(legacy.value).toBeNull();
    expect(errors(legacy).map((item) => [item.code, item.path])).toContainEqual([
      'invalid_attribute',
      'data.parts[0].attributes[0]',
    ]);
  });

  it('requires an explicit core format and rejects unsupported formats and options', () => {
    const raw = json(corpusChain(1).toData());
    for (const format of [undefined, 'full', 'auto', 'unknown'])
      expect(codes(importAggregation({ format, data: raw }))).toContain('invalid_format');
    expect(codes(importCore(reference.compact))).toContain('format_mismatch');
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
    const cyclic = { ...raw };
    cyclic.cycle = cyclic;
    for (const data of [null, [], 'file.json', cyclic]) expect(importCore(data).value).toBeNull();
  });
});

describe('importAggregation diagnostics', () => {
  it('collects independent record and reference errors before calling the reader', () => {
    const raw = json(corpusChain(2).toData());
    raw.parts[0].geometry.faces[0][0] = 9999;
    raw.parts[1].connections[0].plane.xaxis = [0, 0, 0];
    raw.rules[0].part1 = 'missing';
    raw.coll_check = 'yes';
    const before = clone(raw);
    const reader = vi.spyOn(Aggregation, 'fromData');
    const result = importCore(raw);
    expect(result.value).toBeNull();
    expect(reader).not.toHaveBeenCalled();
    reader.mockRestore();
    const paths = errors(result).map((item) => item.path);
    expect(paths).toContain('data.parts[0].geometry.faces[0]');
    expect(paths).toContain('data.parts[1].connections[0].plane');
    expect(paths).toContain('data.rules[0].part1');
    expect(paths).toContain('data.coll_check');
    expect(raw).toEqual(before);
  });

  it('reports a malformed Plane record without changing the input', () => {
    for (const frame of [undefined, null, [], 'invalid']) {
      const raw = corpusAggregation().toData();
      if (frame === undefined) delete raw.parts[0].connections[0].plane;
      else raw.parts[0].connections[0].plane = frame;
      const before = clone(raw);
      expect(importCore(raw)).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'invalid_plane' })]),
      });
      expect(raw).toEqual(before);
    }
  });

  it('reports a malformed placed transform', () => {
    const full = corpusChain(1).toData();
    full.aggregated_parts[0].transform.M00 = 'invalid';
    expect(importCore(full)).toMatchObject({
      value: null,
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'invalid_transform' })]),
    });
  });

  it('reports duplicate Part names instead of collapsing base definitions', () => {
    const raw = json(corpusChain(1).toData());
    raw.parts.push(clone(raw.parts[0]));
    expect(codes(importCore(raw))).toContain('duplicate_name');
  });

  it('reports a broken hierarchy from the reader and returns no partial model', () => {
    const raw = json(corpusChain(2).toData());
    raw.aggregated_parts[1].parent = 999;
    const before = clone(raw);
    const result = importCore(raw);
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('invalid_parent');
    expect(raw).toEqual(before);
  });

  it.each([
    [
      'a placed record with inline geometry and no collider',
      'aggregated_parts["1"].collider',
      'missing_base',
      (raw) => delete raw.aggregated_parts[1].collider,
    ],
    [
      'a placed record without geometry or a base',
      'aggregated_parts["1"].geometry',
      'missing_base',
      (raw) => {
        delete raw.aggregated_parts[1].geometry;
        raw.aggregated_parts[1].name = 'missing';
      },
    ],
    [
      'a partial numeric token in a placed transform',
      'aggregated_parts["1"].transform.M03',
      'invalid_transform',
      (raw) => (raw.aggregated_parts[1].transform.M03 = '1abc'),
    ],
    [
      'a coerced vertex coordinate',
      'aggregated_parts["0"].geometry.vertices[0]',
      'invalid_vertex',
      (raw) => (raw.aggregated_parts[0].geometry.vertices[0][0] = '1'),
    ],
    [
      'a partial numeric dim on a base Part',
      'parts[0].dim',
      'invalid_extent',
      (raw) => (raw.parts[0].dim = '1abc'),
    ],
    [
      'a malformed Rule flag',
      'rules[0].active',
      'invalid_active',
      (raw) => (raw.rules[0].active = 'yes'),
    ],
  ])('reports %s at the same path in validation and reading', (_case, path, code, change) => {
    const raw = json(corpusChain(2).toData());
    change(raw);
    expect(errors(importCore(raw))).toEqual([
      expect.objectContaining({ code, path: `data.${path}` }),
    ]);
    expect(thrown(() => Aggregation.fromData(raw))).toMatchObject({ code, path });
  });

  it('rejects mesh values that would create nonfinite buffers', () => {
    const raw = json(corpusChain(1).toData());
    raw.parts[0].geometry.vertices[0][0] = 1e100;
    expect(codes(importCore(raw))).toContain('invalid_vertex');
  });
});

describe('importAggregation Rule flags and connection indices', () => {
  it.each([undefined, null, true, false])(
    'reads Rule flag %s with GH defaults on Full and Light data',
    (active) => {
      for (const full of [true, false]) {
        const raw = corpusChain(2).toData(full);
        for (const rule of raw.rules) {
          if (active === undefined) delete rule.active;
          else rule.active = active;
        }
        const before = clone(raw);
        const expected = active ?? true;
        const direct = Rule.fromData(raw.rules[0]);
        expect(direct.active).toBe(expected);
        expect(direct.partB).toBe(raw.rules[0].part2);
        const result = importCore(raw);
        expect(result.diagnostics).toEqual([]);
        expect(result.value.rules.every((rule) => rule.active === expected)).toBe(true);
        for (const data of [result.value.toData(full), json(result.value.toData(full))]) {
          const again = importCore(data);
          expect(again.diagnostics).toEqual([]);
          expect(again.value.rules.map((rule) => rule.toData())).toEqual(
            result.value.rules.map((rule) => rule.toData())
          );
        }
        // The stored flag does not gate usable connection rule tables.
        expect(result.value.placePartAtConnection(1, 0, 'B', 1).value).not.toBeNull();
        expect(raw).toEqual(before);
      }
    }
  );

  it('rejects a non-boolean Rule flag without coercing it', () => {
    for (const active of [0, 1, 'false', [], {}]) {
      const raw = corpusChain(2).toData();
      raw.rules[0].active = active;
      const before = clone(raw);
      const result = importCore(raw);
      expect(result.value).toBeNull();
      expect(errors(result)).toContainEqual(
        expect.objectContaining({ code: 'invalid_active', path: 'data.rules[0].active' })
      );
      expect(() => Rule.fromData(raw.rules[0])).toThrow(/boolean active/);
      expect(raw).toEqual(before);
    }
  });

  // One token per way an index can be malformed: partial, decimal, exponent, padded and
  // non-finite strings, unsafe strings and numbers, negative and fractional numbers, other types.
  it.each([
    '0-invalid',
    '0.5',
    '1e0',
    ' 0',
    '0\n',
    'Infinity',
    '9007199254740993',
    -1,
    1.25,
    2 ** 53,
    null,
    false,
    {},
  ])('rejects the malformed connection index %j in Rules and collider indices', (value) => {
    const data = clone(reference.full);
    data.rules[0].conn1 = value;
    data.parts[0].collider.valid_connections = [value];
    const before = clone(data);
    const result = importCore(data);
    expect(result.value).toBeNull();
    expect(result.diagnostics).toEqual(
      expect.arrayContaining(
        ['data.rules[0].conn1', 'data.parts[0].collider.valid_connections[0]'].map((path) =>
          expect.objectContaining({ code: 'invalid_connection_id', path })
        )
      )
    );
    expect(data).toEqual(before);
  });

  it.each([0, '0', '+0', '00', '-0'])(
    'accepts the whole integer form %j on Full and Light data',
    (value) => {
      for (const variant of ['full', 'light']) {
        const data = clone(reference[variant]);
        data.rules[0].conn1 = value;
        data.parts[0].collider.valid_connections = [value];
        const before = clone(data);
        const result = importCore(data);
        expect(result.value).toBeInstanceOf(Aggregation);
        expect(errors(result)).toEqual([]);
        // '-0' reads as -0, which is the same index as 0.
        expect(result.value.rules[0].connectionA === 0).toBe(true);
        expect(result.value.getBaseParts()[0].collider.validConnections[0] === 0).toBe(true);
        expect(data).toEqual(before);
      }
    }
  );

  it('collects malformed and dangling endpoints before calling the reader', () => {
    const data = clone(reference.full);
    data.rules[0].conn1 = '0-invalid';
    data.rules[0].conn2 = 999;
    data.parts[0].collider.valid_connections = [999];
    const reader = vi.spyOn(Aggregation, 'fromData');
    try {
      const result = importCore(data);
      expect(result.value).toBeNull();
      expect(reader).not.toHaveBeenCalled();
      expect(result.diagnostics.map((item) => item.path)).toEqual(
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

  it('checks active, parent and Connection ID indices but keeps text Part IDs', () => {
    const data = clone(reference.full);
    const part = Object.values(data.aggregated_parts)[0];
    part.active_connections = ['0-invalid'];
    part.conn_on_parent = '0-invalid';
    data.parts[0].connections[0].id = '0-invalid';
    expect(importCore(data).diagnostics.map((item) => item.path)).toEqual(
      expect.arrayContaining([
        'data.parts[0].connections[0].id',
        'data.aggregated_parts["0"].active_connections[0]',
        'data.aggregated_parts["0"].conn_on_parent',
      ])
    );
    const single = new Aggregation('text ID', reference.full.parts.map(Part.fromData), [], 42);
    single.placeFirstPart('A');
    const raw = single.toData();
    const record = raw.aggregated_parts[0];
    record.id = '42-beam';
    raw.aggregated_parts = { '42-beam': record };
    raw.aggregated_parts_sequence = ['42-beam'];
    raw.graph = {};
    expect(importCore(raw).value.getParts()[0].id).toBe('42-beam');
  });
});

describe('importAggregation of GH records without JS behaviour', () => {
  const pick = (record, keys) => Object.fromEntries(keys.map((key) => [key, record[key]]));
  const advancedKeys = ['class_type', 'add_collider', 'adjacency_const', 'sub_parts'];
  const keptKeys = ['field', 'catalog', 'global_constraints', 'mode'];

  /**
   * A GH-captured Full/Light inventory aggregation extended with other GH-captured records:
   * mode 1, a scalar Field, an AdvancedPart base and placed instance, and SmartAttributes.
   * The global constraint record is synthetic opaque data.
   */
  function keptData(variant) {
    const data = clone(catalogReference.aggregations.limited_two[variant]);
    const smart = clone(smartReference.part_paths.source);
    const placed = clone(advancedReference.parts.blocked.placed.data);
    data.mode = 1;
    data.field = [clone(fieldReference.growth.field)];
    data.global_constraints = [{ type: 'plane', vendor: { keep: true } }];
    data.parts[0].attributes = smart;
    data.parts.push(clone(advancedReference.parts.blocked.source.data));
    for (const record of Object.values(data.aggregated_parts)) record.attributes = clone(smart);
    placed.id = 2;
    if (variant === 'light') {
      delete placed.geometry;
      delete placed.collider;
    }
    data.aggregated_parts['2'] = placed;
    data.aggregated_parts_sequence.push(2);
    data.graph['2'] = {};
    return data;
  }

  it.each(['full', 'light'])(
    '%s: writes Field, catalog, constraints, mode, AdvancedPart and SmartAttribute records back',
    (variant) => {
      const data = keptData(variant);
      const before = clone(data);
      const result = importCore(data);
      expect(result.value).toBeInstanceOf(Aggregation);
      const out = result.value.toData(variant === 'full');
      for (const key of keptKeys) expect(out[key]).toEqual(data[key]);
      const base = out.parts.find((part) => part.name === 'B');
      expect(pick(base, advancedKeys)).toEqual(pick(data.parts[1], advancedKeys));
      expect(pick(out.aggregated_parts[2], advancedKeys)).toEqual(
        pick(data.aggregated_parts[2], advancedKeys)
      );
      expect(out.parts[0].attributes).toEqual(data.parts[0].attributes);
      for (const id of data.aggregated_parts_sequence)
        expect(out.aggregated_parts[id].attributes).toEqual(data.aggregated_parts[id].attributes);
      expect(importCore(out).value.toData(variant === 'full')).toMatchObject(pick(out, keptKeys));
      expect(data).toEqual(before);
    }
  );

  it.each(['full', 'light'])(
    '%s: warns once for each kept feature that is not evaluated',
    (variant) => {
      expect(importCore(keptData(variant)).diagnostics).toEqual(
        ['data.mode', 'data.field', 'data.catalog', 'data.global_constraints'].map((path) =>
          expect.objectContaining({ severity: 'warning', code: 'feature_not_supported', path })
        )
      );
    }
  );

  it('does not warn for GH empty defaults or mode 0', () => {
    expect(importCore(reference.full).diagnostics).toEqual([]);
  });

  it('places and grows a kept mode-1 Aggregation as mode 0', () => {
    const aggregation = importCore(keptData('full')).value;
    aggregation.collisionCheck = false;
    const placed = aggregation.placePartAtConnection(1, 0, 'A', 1).value;
    expect(placed).not.toBeNull();
    expect(aggregation.aggregateRandom(1).value.completed).toBe(true);
    expect(aggregation.toData().mode).toBe(1);
    const base = aggregation.parts.A;
    const relative = placed.transformation.clone().multiply(base.transformation.clone().invert());
    const records = (part) => part.attributes.map((attribute) => attribute.toData());
    records(placed).forEach((attribute, i) => {
      expect(pick(attribute, ['connections', 'conn_mask'])).toEqual(
        pick(records(base)[i], ['connections', 'conn_mask'])
      );
    });
    expectNumeric(withoutPlaneZ(records(placed)), withoutPlaneZ(records(base.transform(relative))));
  });

  it('keeps unsupported mode, constraints and sub-Parts with warnings instead of rewriting them', () => {
    const raw = json(corpusChain(1).toData());
    raw.mode = 3;
    raw.global_constraints = [{ unsupported: true }];
    raw.parts[0].sub_parts = [clone(raw.parts[0])];
    const before = clone(raw);
    const result = importCore(raw);
    expect(errors(result)).toEqual([]);
    expect(codes(result)).toEqual(['feature_not_supported', 'feature_not_supported']);
    const out = result.value.toData();
    expect(out.mode).toBe(3);
    expect(out.global_constraints).toEqual(raw.global_constraints);
    expect(out.parts[0].sub_parts).toEqual(raw.parts[0].sub_parts);
    expect(raw).toEqual(before);
  });

  it('imports a checked-in GH example and keeps its scalar Field without repair', () => {
    const result = importCore(corner);
    expect(errors(result)).toEqual([]);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'feature_not_supported', path: 'data.field' })
    );
    expect(result.value.toData().field).toEqual(corner.field);
    expect(result.value.getBaseParts()[0].name).toBe(corner.parts[0].name);
    expect(result.value.toData().mode).toBe(corner.mode);
  });
});
