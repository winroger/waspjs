/** WaspJS tests — Validate-only Full/Light diagnostics and runtime placed-state diagnostics. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Aggregation,
  Collider,
  Part,
  importAggregation,
  validateAggregationData,
  validatePlacedState,
} from '../index.js';
import reference from './fixtures/gh-aggregation-reference.json';
import { boxAssembly, chain } from './helpers/aggregations.js';

const clone = (value) => globalThis.structuredClone(value);
const errors = (diagnostics) => diagnostics.filter((d) => d.severity === 'error');
const located = (diagnostics) => diagnostics.map((d) => `${d.code}@${d.path}`);

describe('validateAggregationData', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['full', 'light'])(
    'accepts native %s data without building meshes or Parts',
    (variant) => {
      const builders = [
        vi.spyOn(Aggregation, 'fromData'),
        vi.spyOn(Part, 'fromData'),
        vi.spyOn(Collider, 'fromData'),
      ];
      const data = clone(reference[variant]);
      expect(errors(validateAggregationData(data))).toEqual([]);
      for (const builder of builders) expect(builder).not.toHaveBeenCalled();
      expect(data).toEqual(reference[variant]);
    }
  );

  it('gives the diagnostics that importAggregation reports before reconstruction', () => {
    const data = clone(reference.full);
    data.rules[0].conn2 = 999;
    data.parts[0].connections[0].type = 7;
    data.vendor = { keep: true };
    expect(importAggregation({ format: 'core', data }).diagnostics).toEqual(
      validateAggregationData(data)
    );
  });

  it('reports independent errors of one record and of several records together', () => {
    const data = clone(reference.full);
    const placed = Object.values(data.aggregated_parts)[0];
    placed.active_connections = [-1];
    placed.conn_on_parent = 'x';
    placed.dim = 'wide';
    data.parts[0].connections[1].plane.xaxis = [0, 0, 0];
    data.parts[0].attributes = [{ label: 'not an attribute' }, { name: 'x', values: 1 }];
    data.rules[0].part1 = '';
    expect(located(errors(validateAggregationData(data)))).toEqual(
      expect.arrayContaining([
        'invalid_connection_id@data.aggregated_parts["0"].active_connections[0]',
        'invalid_connection_id@data.aggregated_parts["0"].conn_on_parent',
        'invalid_extent@data.aggregated_parts["0"].dim',
        'invalid_plane@data.parts[0].connections[1].plane',
        'invalid_attribute@data.parts[0].attributes[0]',
        'invalid_attribute@data.parts[0].attributes[1]',
        'invalid_part_name@data.rules[0].part1',
      ])
    );
  });

  it('checks the placed hierarchy and graph edges of the records', () => {
    const data = clone(reference.full);
    const [id, record] = Object.entries(data.aggregated_parts)[1];
    record.children = [record.id];
    data.graph[id] = { 999: { start: Number(id), end: 999, conn_start: 0, conn_end: 0 } };
    const codes = errors(validateAggregationData(data)).map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['invalid_children', 'invalid_graph']));
    data.graph = [];
    expect(located(validateAggregationData(data))).toContain('invalid_graph@data.graph');
  });

  it('never throws for malformed input', () => {
    const cyclic = { name: 'cyclic', parts: [] };
    cyclic.vendor = cyclic;
    const inputs = [
      null,
      [],
      'aggregation.json',
      cyclic,
      { name: 'functions', vendor: () => 1, parts: [{ name: 'A', handler: () => 1 }] },
      { name: 'shapes', parts: 'A', rules: [null, 5, { part1: 1 }], aggregated_parts: { 0: null } },
      { name: 'graph', aggregated_parts: [], graph: { 0: [] } },
      { name: 'sequence', aggregated_parts: [{ id: 1 }], aggregated_parts_sequence: 'x' },
    ];
    for (const data of inputs) {
      const diagnostics = validateAggregationData(data);
      expect(errors(diagnostics).length).toBeGreaterThan(0);
    }
    expect(located(validateAggregationData(cyclic))).toEqual([
      'invalid_json@data["vendor"]["vendor"]',
    ]);
  });
});

describe('validatePlacedState', () => {
  it('returns no diagnostics for a consistent aggregation', () => {
    expect(validatePlacedState(chain(boxAssembly(), 3))).toEqual([]);
  });

  it('reports every inconsistency instead of the first one', () => {
    const assembly = chain(boxAssembly(), 3);
    const [root, middle, leaf] = assembly.getParts();
    leaf.id = middle.id;
    root.activeConnections = [7];
    expect(located(validatePlacedState(assembly))).toEqual(
      expect.arrayContaining([
        'duplicate_id@aggregatedParts[2].id',
        'invalid_connections@aggregatedParts[0].activeConnections',
        'invalid_children@aggregatedParts[1].children',
      ])
    );
    // The editing guard shares the checks and stops at the first one.
    expect(assembly.disconnectPart(1).diagnostics).toEqual([
      expect.objectContaining({
        code: 'invalid_connections',
        path: 'aggregatedParts[0].activeConnections',
      }),
    ]);
  });
});
