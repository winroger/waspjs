/** WaspJS tests — placed-Part state, removal and Part IDs against GH-Wasp records. */
import { describe, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { Aggregation, Graph, Rule, importAggregation } from '../index.js';
import reference from './fixtures/gh-aggregation-reference.json';
import { clone, expectNumeric, sortFaces, withoutPlaneZ } from './helpers/data.js';
import {
  assemblyState,
  corpusAggregation,
  corpusChain,
  expectRoundtrip,
  remapPartIds,
} from './helpers/aggregations.js';

const maxId = Number.MAX_SAFE_INTEGER;

/** Graph, sequence and placed Parts; GH transports X/Y plane axes only. */
const placementState = (data) =>
  sortFaces(
    withoutPlaneZ({
      graph: data.graph,
      sequence: data.aggregated_parts_sequence,
      parts: data.aggregated_parts,
    })
  );

/** Parenting, occupancy and sequence graph agree with each other. */
function expectConsistent(aggregation) {
  const data = aggregation.toData();
  const byId = new Map(aggregation.aggregatedParts.map((part) => [part.id, part]));
  expect(aggregation.graph.getNodes().map(String).sort()).toEqual(
    [...byId.keys()].map(String).sort()
  );
  for (const part of aggregation.aggregatedParts) {
    expect(new Set(part.activeConnections).size).toBe(part.activeConnections.length);
    for (const id of part.children) expect(byId.get(id).parent).toBe(part.id);
    if (part.parent === null) continue;
    const parent = byId.get(part.parent);
    expect(parent.children).toContain(part.id);
    expect(parent.activeConnections).not.toContain(part.connOnParent);
    expect(part.activeConnections).not.toContain(part.connToParent);
    expect(data.graph[part.parent][part.id]).toEqual({
      start: part.parent,
      end: part.id,
      conn_start: part.connOnParent,
      conn_end: part.connToParent,
    });
  }
}

/** Import a remapped export and check that it loads without diagnostics. */
function importRemapped(aggregation, ids, includeGeometry = true, sequence = ids) {
  const data = remapPartIds(aggregation.toData(includeGeometry), ids, sequence);
  const result = importAggregation({ format: 'core', data });
  expect(result.diagnostics).toEqual([]);
  return result.value;
}

describe('Aggregation state against GH-Wasp', () => {
  it('records the same sequence graph and placed Parts as GH while placing', () => {
    const aggregation = corpusChain();
    expectNumeric(placementState(aggregation.toData()), placementState(reference.full));
    expectConsistent(aggregation);
  });

  it.each(['full', 'light'])('imports GH %s data and continues like the GH trace', (variant) => {
    const input = clone(reference[variant]);
    const before = clone(input);
    const aggregation = Aggregation.fromData(input);
    expectNumeric(placementState(aggregation.toData()), placementState(reference.full));
    expect(aggregation.placePartAtConnection(2, 0, 'B', 1).value).not.toBeNull();
    expectNumeric(placementState(aggregation.toData()), placementState(reference.continued));
    expectConsistent(aggregation);
    expect(input).toEqual(before);
  });

  it.each([true, false])(
    'keeps pruned free connections, graph edge keys and extra metadata (Full=%s)',
    (includeGeometry) => {
      const raw = corpusChain().toData(includeGeometry);
      raw.metadata = { custom: { values: [1, false] } };
      raw.aggregated_parts[0].active_connections = [];
      raw.graph[0][1].label = 'retained';
      const aggregation = Aggregation.fromData(raw);
      expect(aggregation.aggregatedParts[0].activeConnections).toEqual([]);
      expect(aggregation.toData().metadata).toEqual(raw.metadata);
      expect(aggregation.graph.toData()[0][1].label).toBe('retained');
      raw.metadata.custom.values[0] = 9;
      expect(aggregation.toData().metadata.custom.values[0]).toBe(1);
    }
  );

  it.each([undefined, {}])('rebuilds a legacy graph %j from parenting', (graph) => {
    const raw = corpusChain().toData();
    raw.graph = graph;
    expect(Aggregation.fromData(raw).graph.toData()).toEqual(reference.full.graph);
  });

  it('exports the parenting graph of directly assigned Parts without changing the live graph', () => {
    const aggregation = corpusChain();
    aggregation.graph = new Graph();
    expect(aggregation.toData().graph).toEqual(reference.full.graph);
    expect(aggregation.graph.toData()).toEqual({});
  });

  it('keeps JS occupancy and the second Rule endpoint where the GH reader loses them', () => {
    expect(reference.native_imports.full.aggregated_parts[0].active_connections).toEqual([0, 1]);
    expect(reference.native_imports.full.rules[0].part2).toBe('A');
    const aggregation = Aggregation.fromData(reference.full);
    expect(aggregation.aggregatedParts[0].activeConnections).toEqual([1]);
    expect(aggregation.rules[0].partB).toBe('B');
    expect(reference.trimmed.aggregated_parts[1].children).toEqual([2]);
  });

  it('does not alias exported parenting or occupancy arrays', () => {
    const aggregation = corpusChain();
    const out = aggregation.toData();
    out.aggregated_parts[0].children.push(99);
    out.aggregated_parts[0].active_connections.push(0);
    expect(aggregation.aggregatedParts[0].children).toEqual([1]);
    expect(aggregation.aggregatedParts[0].activeConnections).toEqual([1]);
  });

  it('keeps coll_check=false and obeys it in manual and random placement', () => {
    const raw = corpusChain(1).toData();
    raw.coll_check = false;
    const manual = Aggregation.fromData(raw);
    expect(manual.placePartAtConnection(0, 0, 'C', 1).value).not.toBeNull();
    expect(manual.toData().coll_check).toBe(false);
    const random = Aggregation.fromData(raw);
    random.rules = [new Rule('A', 0, 'C', 1)];
    random.aggregatedParts[0].resetPart(random.rules);
    random.aggregatedParts[0].activeConnections = [0];
    expect(random.addPartToAggregation().value).not.toBeNull();
    expect(random.graph.getEdges()).toEqual([[0, 1]]);
  });
});

describe('Aggregation.fromData state checks', () => {
  const invalid = {
    missing_sequence_entry: (data) => data.aggregated_parts_sequence.push(999),
    duplicate_sequence: (data) => {
      data.aggregated_parts_sequence = [0, 0, 2];
    },
    duplicate_id: (data) => {
      data.aggregated_parts[1].id = 0;
    },
    missing_base: (data) => {
      delete data.aggregated_parts[1].geometry;
      data.aggregated_parts[1].name = 'Missing';
    },
    unknown_parent: (data) => {
      data.aggregated_parts[1].parent = 99;
    },
    stale_child: (data) => {
      data.aggregated_parts[0].children.push(99);
    },
    bad_connection: (data) => {
      data.aggregated_parts[1].conn_on_parent = 99;
    },
    missing_graph_node: (data) => {
      delete data.graph[2];
    },
    unknown_graph_node: (data) => {
      data.graph[99] = {};
    },
    bad_graph_edge: (data) => {
      data.graph[0][1].conn_start = 99;
    },
    duplicate_active: (data) => {
      data.aggregated_parts[0].active_connections = [1, 1];
    },
    invalid_active: (data) => {
      data.aggregated_parts[0].active_connections = [99];
    },
    invalid_graph: (data) => {
      data.graph = [];
    },
    compact_format: (data) => {
      data.aggregation_name = data.name;
      delete data.name;
    },
  };
  it.each(Object.entries(invalid))('rejects %s instead of discarding state', (_name, mutate) => {
    const raw = corpusChain().toData();
    mutate(raw);
    expect(() => Aggregation.fromData(raw)).toThrow();
  });

  it('names the compact Save/Load format when rejecting it', () => {
    expect(() => Aggregation.fromData({ aggregation_name: 'compact', parts: {} })).toThrow(
      /Compact/
    );
  });

  it('rejects a cyclic hierarchy even when all graph edges and reciprocal links exist', () => {
    const raw = corpusChain(2).toData();
    raw.aggregated_parts[0].parent = 1;
    raw.aggregated_parts[0].conn_on_parent = 0;
    raw.aggregated_parts[0].conn_to_parent = 1;
    raw.aggregated_parts[1].children = [0];
    raw.graph[1][0] = { start: 1, end: 0, conn_start: 0, conn_end: 1 };
    expect(() => Aggregation.fromData(raw)).toThrow(/Cyclic/);
  });

  it('orders legacy array input by the explicit sequence', () => {
    const raw = corpusChain().toData();
    raw.aggregated_parts = Object.values(raw.aggregated_parts).reverse();
    expect(Aggregation.fromData(raw).aggregatedParts.map((part) => part.id)).toEqual([0, 1, 2]);
  });
});

describe('Aggregation.removePartFromAggregation', () => {
  it('removes a leaf, reopens only its parent connection and keeps IDs monotonic', () => {
    const aggregation = corpusChain();
    const leaf = aggregation.getParts()[2];
    expect(aggregation.removePartFromAggregation(2)).toEqual({ value: [leaf], diagnostics: [] });
    expect(aggregation.aggregatedParts.map((part) => part.id)).toEqual([0, 1]);
    expect(aggregation.graph.toData()).toEqual(reference.trimmed.graph);
    expect(aggregation.aggregatedParts[0].activeConnections).toEqual([1]);
    expect(aggregation.aggregatedParts[1].children).toEqual([]);
    expect(aggregation.aggregatedParts[1].activeConnections).toEqual([0]);
    expect(aggregation.removePartFromAggregation(2)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unknown_part' }],
    });
    expect(aggregation.placePartAtConnection(1, 0, 'B', 1).value.id).toBe(3);
    expectConsistent(aggregation);
  });

  it('removes a dependent subtree in the live array and keeps a separate branch', () => {
    const aggregation = corpusChain();
    const live = aggregation.getParts();
    expect(aggregation.placePartAtConnection(0, 1, 'B', 0).value).not.toBeNull();
    const removed = aggregation.removePartFromAggregation(1).value;
    expect(removed.map((part) => part.id)).toEqual([1, 2]);
    expect(aggregation.aggregatedParts.map((part) => part.id)).toEqual([0, 3]);
    expect(aggregation.getParts()).toBe(live);
    expect(aggregation.removedParts.map((part) => part.id)).toEqual([1, 2]);
    expect(aggregation.aggregatedParts[0].children).toEqual([3]);
    expect(aggregation.aggregatedParts[0].activeConnections).toEqual([0]);
    expectConsistent(aggregation);
    const loaded = Aggregation.fromData(aggregation.toData(false));
    expect(loaded.placePartAtConnection(0, 0, 'B', 1).value.id).toBe(4);
    expectConsistent(loaded);
  });

  it('removes a root with all descendants and keeps allocating after the last ID', () => {
    const aggregation = corpusChain();
    expect(aggregation.removePartFromAggregation(0).value).toHaveLength(3);
    expect(aggregation.graph.toData()).toEqual({});
    expect(aggregation.aggregatedParts).toEqual([]);
    expect(aggregation.placeFirstPart('A').value.id).toBe(3);
    expectConsistent(aggregation);
  });

  it.each([true, false])('removes a child listed before its parent (Full=%s)', (full) => {
    const aggregation = importRemapped(corpusChain(2), [0, 1], full, [1, 0]);
    const live = aggregation.getParts();
    expect(aggregation.removePartFromAggregation(1).value.map((part) => part.id)).toEqual([1]);
    expect(aggregation.getParts()).toBe(live);
    expect(aggregation.getParts()[0].activeConnections).toContain(0);
    expectRoundtrip(aggregation);
  });

  it('removes a branch by parent links in a mixed-ID import', () => {
    const source = corpusChain(2);
    source.placePartAtConnection(0, 1, 'B', 0);
    source.placePartAtConnection(1, 0, 'B', 1);
    const sequence = [100, 'side', 70, 'root'];
    const aggregation = importRemapped(source, ['root', 70, 'side', 100], false, sequence);
    const removed = aggregation.removePartFromAggregation(70).value.map((part) => part.id);
    expect(removed.sort()).toEqual([100, 70]);
    expect(aggregation.getParts().map((part) => part.id)).toEqual(['side', 'root']);
    const root = aggregation.getParts().find((part) => part.id === 'root');
    expect(root.activeConnections).toContain(0);
    expectRoundtrip(aggregation);
  });
});

describe('Aggregation Part IDs', () => {
  it('normalizes only whole integer strings and keeps sparse and text IDs and the sequence', () => {
    const ids = ['42-root', 10, 70];
    const aggregation = Aggregation.fromData(remapPartIds(corpusChain().toData(), ids));
    expect(aggregation.aggregatedParts.map((part) => part.id)).toEqual(ids);
    expect(aggregation.toData().aggregated_parts_sequence).toEqual(ids);
    expect(aggregation.placePartAtConnection(70, 0, 'B', 1).value.id).toBe(71);
    expectConsistent(aggregation);
  });

  it('keeps object-property names as IDs through core exports', () => {
    const aggregation = Aggregation.fromData(remapPartIds(corpusChain(1).toData(), ['__proto__']));
    expect(Object.keys(aggregation.toData().aggregated_parts)).toEqual(['__proto__']);
    const reloaded = Aggregation.fromData(JSON.parse(JSON.stringify(aggregation.toData())));
    expect(reloaded.aggregatedParts[0].id).toBe('__proto__');
  });

  it('continues after the highest ID when placing into a re-imported Aggregation', () => {
    expect(corpusAggregation().placeFirstPart('A').value.id).toBe(0);
    const restored = Aggregation.fromData(corpusChain(2).toData());
    expect(restored.placePartAtConnection(1, 0, 'B', 1).value.id).toBe(2);
    expect(restored.aggregatedParts.map((part) => part.id)).toEqual([0, 1, 2]);
  });

  it.each([true, false])(
    'allocates the last safe ID once, then reports id_exhausted without changes (Full=%s)',
    (full) => {
      const aggregation = importRemapped(corpusChain(1), [maxId - 1], full);
      expect(aggregation.placePartAtConnection(maxId - 1, 0, 'B', 1).value.id).toBe(maxId);
      const before = assemblyState(aggregation);
      for (let repeat = 0; repeat < 2; repeat++) {
        expect(aggregation.placePartAtConnection(maxId, 0, 'B', 1)).toMatchObject({
          value: null,
          diagnostics: [{ code: 'id_exhausted' }],
        });
        expect(assemblyState(aggregation)).toEqual(before);
      }
      expectRoundtrip(aggregation);
    }
  );

  it.each(['placeFirstPart', 'addFirstPartToAggregation', 'addPartToAggregation'])(
    '%s seeds with the last safe ID once, also after removal, then stops before drawing',
    (method) => {
      const aggregation = importRemapped(corpusChain(1), [maxId - 1]);
      aggregation.removePartFromAggregation(maxId - 1);
      expect(aggregation[method]('A').value).not.toBeNull();
      expect(aggregation.getParts().map((part) => part.id)).toEqual([maxId]);
      expectRoundtrip(aggregation);
      aggregation.removePartFromAggregation(maxId);
      const draw = vi.spyOn(aggregation, 'randomFn');
      const before = assemblyState(aggregation);
      expect(aggregation[method]('A')).toMatchObject({
        value: null,
        diagnostics: [{ code: 'id_exhausted' }],
      });
      expect(draw).not.toHaveBeenCalled();
      expect(assemblyState(aggregation)).toEqual(before);
    }
  );

  it('stops random attachment and batch growth at exhaustion before drawing or editing', () => {
    const aggregation = importRemapped(corpusChain(1), [maxId]);
    const draw = vi.spyOn(aggregation, 'randomFn');
    const before = assemblyState(aggregation);
    expect(aggregation.addPartToAggregation().value).toBeNull();
    expect(aggregation.aggregateRandom(2).value.completed).toBe(false);
    expect(draw).not.toHaveBeenCalled();
    expect(assemblyState(aggregation)).toEqual(before);
    aggregation.removePartFromAggregation(maxId);
    const empty = assemblyState(aggregation);
    expect(aggregation.aggregateRandom(1).value.completed).toBe(false);
    expect(assemblyState(aggregation)).toEqual(empty);
  });

  it('keeps completed random batch progress when the next ID is exhausted', () => {
    const aggregation = importRemapped(corpusChain(1), [maxId - 1]);
    aggregation.collisionCheck = false;
    expect(aggregation.aggregateRandom(2).value.completed).toBe(false);
    expect(aggregation.getParts().map((part) => part.id)).toEqual([maxId - 1, maxId]);
    expectRoundtrip(aggregation);
  });
});

if (process.env.WASP_STATE_OUTPUT) {
  const aggregation = corpusChain();
  const full = aggregation.toData();
  const light = aggregation.toData(false);
  const continued = {};
  for (const [name, data] of [
    ['full', full],
    ['light', light],
  ]) {
    const loaded = Aggregation.fromData(data);
    loaded.placePartAtConnection(2, 0, 'B', 1);
    continued[name] = loaded.toData();
  }
  writeFileSync(
    process.env.WASP_STATE_OUTPUT,
    JSON.stringify({ full, light, continued }, null, 2) + '\n'
  );
}
