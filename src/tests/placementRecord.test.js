/** WaspJS tests — placement records against shared definitions. */
import { describe, expect, it, vi } from 'vitest';
import {
  Aggregation,
  Attribute,
  ModelError,
  Rule,
  definitionFingerprint,
  setDefinitionFingerprint,
  importAggregation,
} from '../index.js';
import { translation } from './helpers/data.js';
import { boxPart } from './helpers/parts.js';
import { boxAssembly, chain } from './helpers/aggregations.js';
import stick from './fixtures/examples/example_stick/aggregation.json';

const clone = (value) => globalThis.structuredClone(value);
const json = (value) => JSON.parse(JSON.stringify(value));
const emptyStick = (seed = 7) =>
  Aggregation.fromData({
    ...clone(stick),
    aggregated_parts: {},
    aggregated_parts_sequence: [],
    graph: {},
    rnd_seed: seed,
  });
const catalog = emptyStick();
const grown = (count = 20) => {
  const aggregation = emptyStick();
  expect(aggregation.aggregateRandom(count).value.added).toBe(count);
  return aggregation;
};
const reload = (aggregation, definitions = catalog) =>
  Aggregation.fromPlacementData(json(aggregation.toPlacementData()), definitions);
const expectSameModel = (actual, expected) => {
  for (const includeGeometry of [true, false])
    expect(JSON.stringify(actual.toData(includeGeometry))).toBe(
      JSON.stringify(expected.toData(includeGeometry))
    );
};
const modelError = (action) => {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ModelError);
    return error;
  }
  throw new Error('Expected a ModelError');
};

describe('placement record format', () => {
  it('writes poses, joints and open slots against a definitions fingerprint', () => {
    const aggregation = grown(3);
    const record = aggregation.toPlacementData();
    expect(Object.keys(record)).toEqual([
      'format',
      'version',
      'name',
      'definitions',
      'next_id',
      'coll_check',
      'mode',
      'rnd_seed',
      'parts',
    ]);
    expect(record).toMatchObject({
      format: 'waspjs.placement',
      version: 1,
      name: stick.name,
      definitions: { fingerprint: definitionFingerprint(catalog) },
      next_id: 3,
      coll_check: aggregation.collisionCheck,
      rnd_seed: 7,
    });
    expect(record.parts.map((entry) => Object.keys(entry))).toEqual(
      record.parts.map(() => [
        'id',
        'name',
        'transform',
        'parent',
        'conn_on_parent',
        'conn_to_parent',
        'active_connections',
      ])
    );
    const [first, second] = aggregation.getParts();
    expect(record.parts[1]).toEqual({
      id: second.id,
      name: second.name,
      transform: expect.objectContaining({ M00: second.transformation.elements[0] }),
      parent: first.id,
      conn_on_parent: second.connOnParent,
      conn_to_parent: second.connToParent,
      active_connections: second.activeConnections,
    });
    expect(JSON.stringify(record).length).toBeLessThan(
      JSON.stringify(aggregation.toData(false)).length / 10
    );
  });

  it('leaves Full/Light output keys unchanged', () => {
    const data = grown(2).toData(false);
    for (const key of ['format', 'version', 'next_id', 'definitions'])
      expect(data).not.toHaveProperty(key);
    expect(Object.keys(data.aggregated_parts[0])).not.toContain('next_id');
  });
});

describe('placement record round trips', () => {
  it('reproduces Full and Light output, graph and open slots, and is a fixed point', () => {
    const aggregation = grown();
    const record = json(aggregation.toPlacementData());
    const loaded = Aggregation.fromPlacementData(record, catalog);
    expectSameModel(loaded, aggregation);
    expect(loaded.getParts().map((part) => part.activeConnections)).toEqual(
      aggregation.getParts().map((part) => part.activeConnections)
    );
    expect(json(loaded.toPlacementData())).toEqual(record);
  });

  it('shares base definitions and rules instead of copying them', () => {
    const loaded = reload(grown(2));
    expect(loaded.rules).toBe(catalog.rules);
    for (const name of Object.keys(catalog.parts))
      expect(loaded.parts[name]).toBe(catalog.parts[name]);
  });

  it('continues growth with the restored rule tables', () => {
    const loaded = reload(grown(5));
    expect(loaded.aggregateRandom(5).value.added).toBe(5);
    expect(loaded.getParts().map((part) => part.id)).toEqual([...Array(10).keys()]);
  });

  it('keeps the ID allocator, so removed IDs are not reused', () => {
    const aggregation = grown(6);
    const last = aggregation.getParts().at(-1);
    expect(aggregation.removePartFromAggregation(last.id).value).toHaveLength(1);
    const loaded = reload(aggregation);
    expect(loaded.toPlacementData().next_id).toBe(6);
    const placed = loaded.addPartToAggregation().value;
    expect(placed.id).toBe(6);
  });

  it('writes children, attributes and graph only when they cannot be derived', () => {
    const aggregation = boxAssembly({ parts: [boxPart('A', { hasRotatedVariants: true })] });
    const root = aggregation.placeFirstPart('A').value;
    aggregation.placePartAtConnection(root.id, 0, 'A', 2);
    aggregation.placePartAtConnection(root.id, 2, 'A', 0);
    const definitions = new Aggregation('catalog', aggregation.getBaseParts(), aggregation.rules);
    expect(Object.keys(aggregation.toPlacementData().parts[0])).not.toContain('children');

    root.children.reverse();
    aggregation.getParts()[1].attributes = [
      new Attribute('wasp.note', [{ type: 'Dictionary', valid: true, value: { a: 1 } }], false),
    ];
    aggregation.graph.addEdge(1, 2, 1, 3);
    const record = json(aggregation.toPlacementData());
    expect(record.parts[0].children).toEqual([2, 1]);
    expect(record.parts[1].attributes).toEqual([
      expect.objectContaining({
        name: 'wasp.note',
        values: [expect.objectContaining({ value: { a: 1 } })],
      }),
    ]);
    expect(record.parts[2]).not.toHaveProperty('attributes');
    expect(record.graph[1][2]).toEqual({ start: 1, end: 2, conn_start: 1, conn_end: 3 });
    expectSameModel(Aggregation.fromPlacementData(record, definitions), aggregation);
  });

  it('reloads moved components at their stored poses', () => {
    const aggregation = boxAssembly();
    const root = aggregation.placeFirstPart('A').value;
    aggregation.placePartAtConnection(root.id, 1, 'B', 0);
    expect(aggregation.transformComponents([root.id], translation(3, 4, 5)).value).toHaveLength(2);
    const definitions = new Aggregation('catalog', aggregation.getBaseParts(), aggregation.rules);
    const loaded = Aggregation.fromPlacementData(json(aggregation.toPlacementData()), definitions);
    expect(loaded.getParts().map((part) => part.transformation.elements)).toEqual(
      aggregation.getParts().map((part) => part.transformation.elements)
    );
    expect(JSON.stringify(loaded.toData(false))).toBe(JSON.stringify(aggregation.toData(false)));
  });

  it('keeps unknown top-level record keys and drops unknown entry keys', () => {
    const record = json(grown(2).toPlacementData());
    record.app = { revision: 3 };
    record.parts[0].note = 'dropped';
    const written = Aggregation.fromPlacementData(record, catalog).toPlacementData();
    expect(Object.keys(written)[0]).toBe('app');
    expect(written.app).toEqual({ revision: 3 });
    expect(written.parts[0]).not.toHaveProperty('note');
  });
});

describe('placement record errors', () => {
  it('rejects definitions with another fingerprint', () => {
    const record = json(grown(2).toPlacementData());
    const changed = emptyStick();
    changed.rules = [
      ...changed.rules,
      new Rule(changed.rules[0].partA, 0, changed.rules[0].partB, 0),
    ];
    const error = modelError(() => Aggregation.fromPlacementData(record, changed));
    expect(error).toMatchObject({ code: 'definition_mismatch', path: 'definitions.fingerprint' });
    expect(error.message).toContain(record.definitions.fingerprint);
  });

  it('names every entry whose base definition is missing', () => {
    const record = json(grown(3).toPlacementData());
    record.parts[1].name = 'missing-a';
    record.parts[2].name = 'missing-b';
    const error = modelError(() => Aggregation.fromPlacementData(record, catalog));
    expect(error).toMatchObject({ code: 'missing_base', path: 'parts[1].name' });
    expect(error.message).toMatch(/parts\[1\] "missing-a".*parts\[2\] "missing-b"/);
  });

  it.each([
    ['format', (record) => (record.format = 'other'), 'unsupported_format', 'format'],
    ['version', (record) => (record.version = 2), 'unsupported_format', 'version'],
    ['next_id', (record) => (record.next_id = 1), 'invalid_record', 'next_id'],
    [
      'transform',
      (record) => delete record.parts[1].transform,
      'invalid_transform',
      'parts[1].transform',
    ],
  ])('rejects an invalid %s', (_label, edit, code, path) => {
    const record = json(grown(3).toPlacementData());
    edit(record);
    expect(modelError(() => Aggregation.fromPlacementData(record, catalog))).toMatchObject({
      code,
      path,
    });
  });

  it('rejects a placed state with an inconsistent joint', () => {
    const record = json(grown(3).toPlacementData());
    record.parts[2].parent = 99;
    expect(() => Aggregation.fromPlacementData(record, catalog)).toThrow(ModelError);
  });
  it('imports a placement record through importAggregation with diagnostics', () => {
    const aggregation = boxAssembly();
    chain(aggregation, 3);
    const record = JSON.parse(JSON.stringify(aggregation.toPlacementData()));
    const loaded = importAggregation({
      format: 'placement',
      data: record,
      definitions: aggregation,
    });
    expect(loaded.diagnostics).toEqual([]);
    expect(loaded.value.toData()).toEqual(aggregation.toData());
    const other = boxAssembly({ parts: [boxPart('A', { length: 3 })] });
    const mismatch = importAggregation({ format: 'placement', data: record, definitions: other });
    expect(mismatch.value).toBeNull();
    expect(mismatch.diagnostics[0]).toMatchObject({
      code: 'definition_mismatch',
      path: 'data.definitions.fingerprint',
    });
    expect(importAggregation({ format: 'placement', data: record }).diagnostics[0].code).toBe(
      'missing_definitions'
    );
    expect(
      importAggregation({ format: 'core', data: aggregation.toData(), definitions: aggregation })
        .diagnostics[0].code
    ).toBe('unsupported_option');
  });

  it('returns no placement value when an option is unsupported', () => {
    const aggregation = chain(boxAssembly(), 2);
    const data = json(aggregation.toPlacementData());
    expect(
      importAggregation({ format: 'placement', data, definitions: aggregation, bogus: 1 })
    ).toEqual({
      value: null,
      diagnostics: [expect.objectContaining({ code: 'unsupported_option', path: 'bogus' })],
    });
  });
  it('reuses a stored fingerprint instead of hashing the definitions again', () => {
    const catalog = boxAssembly();
    chain(catalog, 3);
    const stored = definitionFingerprint(catalog);
    const fresh = boxAssembly();
    chain(fresh, 3);
    const hashed = fresh.rules.map((rule) => vi.spyOn(rule, 'toData'));
    setDefinitionFingerprint(fresh, stored);
    const record = fresh.toPlacementData();
    const reloaded = Aggregation.fromPlacementData(record, fresh);
    for (const spy of hashed) expect(spy).not.toHaveBeenCalled();
    expect(record.definitions.fingerprint).toBe(stored);
    expect(reloaded.toData()).toEqual(fresh.toData());
    setDefinitionFingerprint(fresh, 'sha256:' + '0'.repeat(64));
    expect(() => Aggregation.fromPlacementData(record, fresh)).toThrow(ModelError);
    expect(() => setDefinitionFingerprint(fresh, 'md5:abc')).toThrow(ModelError);
  });
});
