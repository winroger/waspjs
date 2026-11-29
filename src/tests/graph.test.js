/** WaspJS tests — Graph queries, copies and connection-origin graphs against GH-Wasp. */
import { describe, expect, it } from 'vitest';
import { Graph, Rule } from '../index.js';
import reference from './fixtures/gh-aggregation-reference.json';
import { clone, translation } from './helpers/data.js';
import { corpusChain } from './helpers/aggregations.js';

describe('Graph against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
  });

  it('matches directed queries, groups, edge attributes and duplicate-pair behaviour', () => {
    const graph = Graph.fromData(reference.full.graph);
    const expected = reference.graph_queries;
    expect(graph.getNodes()).toEqual(expected.nodes);
    expect(graph.getEdges()).toEqual(expected.edges);
    expect(graph.getEdges(false)).toEqual(expected.grouped);
    // Runtime edges are camelCase; the wire keys are conn_start/conn_end.
    const runtime = (edge) => ({
      start: edge.start,
      end: edge.end,
      connStart: edge.conn_start,
      connEnd: edge.conn_end,
    });
    expect(graph.getEdgesAttributes()).toEqual(expected.attributes.map(runtime));
    expect(graph.getEdgesAttributes(false)).toEqual(
      expected.grouped_attributes.map((group) => group.map(runtime))
    );
    expect(graph.countEdges()).toBe(expected.count);
    graph.addEdge(0, 1, 9, 9);
    graph.removeNode(1);
    expect(graph.toData()).toEqual(reference.graph_after_remove);
    // GH's JSON reader leaves string keys, so removing an integer ID can miss.
    expect(reference.graph_reader_after_remove).toHaveProperty('1');
  });

  it.each([
    ['full_graph', []],
    ['filtered_graph', [true, 0.002, true]],
    ['custom_graph', [true, 0.002, true, [new Rule('B', 1, 'A', 0)]]],
  ])('builds the GH %s from connection origins', (key, options) => {
    expect(Graph.fromAggregation(corpusChain(), ...options).toData()).toEqual(reference[key]);
  });
});

describe('Graph.fromAggregation', () => {
  it('returns the live sequence graph when geometry is not recomputed', () => {
    const aggregation = corpusChain();
    expect(Graph.fromAggregation(aggregation, false)).toBe(aggregation.graph);
  });

  it('matches origins within a model-unit tolerance and keeps isolated nodes', () => {
    const aggregation = corpusChain(2);
    aggregation.aggregatedParts[1] = aggregation.aggregatedParts[1].transform(
      translation(0, 0.0015, 0)
    );
    expect(Graph.fromAggregation(aggregation, true, 0.002).countEdges()).toBe(2);
    const graph = Graph.fromAggregation(aggregation, true, 0.001);
    expect(graph.countEdges()).toBe(0);
    expect(graph.getNodes()).toEqual([0, 1]);
  });

  it('keeps the first connection pair of a Part pair, as GH does', () => {
    const aggregation = corpusChain(2);
    const connections = aggregation.aggregatedParts[0].connections;
    connections.push(connections[0].copy());
    const graph = Graph.fromAggregation(aggregation);
    expect(graph.countEdges()).toBe(2);
    expect(graph.graphDictionary[0][1].connStart).toBe(0);
  });
});

describe('Graph records', () => {
  it('does not alias inputs, exported snapshots or queried edge attributes', () => {
    const raw = clone(reference.full.graph);
    raw[0][1].metadata = { label: 'keep' };
    const graph = Graph.fromData(raw);
    raw[0][1].metadata.label = 'input changed';
    const output = graph.toData();
    output[0][1].metadata.label = 'output changed';
    graph.getEdgesAttributes()[0].connStart = 9;
    expect(graph.toData()[0][1].metadata.label).toBe('keep');
    expect(graph.toData()[0][1].conn_start).toBe(raw[0][1].conn_start);
  });

  it('copies nodes, edges and kept edge keys independently', () => {
    const raw = clone(reference.full.graph);
    raw[0][1].metadata = { label: 'keep' };
    const graph = Graph.fromData(raw);
    const copy = graph.copy();
    expect(copy.toData()).toEqual(graph.toData());
    copy.addEdge(0, 2, 1, 1);
    copy.graphDictionary[0][1].connEnd = 7;
    copy.removeNode(2);
    expect(graph.toData()).toEqual(raw);
  });

  it('supports arbitrary string IDs, including object-property names', () => {
    const graph = new Graph();
    graph.addNode('__proto__');
    graph.addNode('42-beam');
    graph.addEdge('__proto__', '42-beam', 0, 1);
    const restored = Graph.fromData(JSON.parse(JSON.stringify(graph.toData())));
    expect(restored.getNodes()).toEqual(['__proto__', '42-beam']);
    expect(restored.getEdges()).toEqual([['__proto__', '42-beam']]);
  });

  it('rejects attribute export, malformed adjacency records and negative tolerances', () => {
    expect(() => new Graph().toData(true)).toThrow(/not implemented/);
    expect(() => Graph.fromData([])).toThrow(/dictionary/);
    expect(() => Graph.fromData({ 0: [] })).toThrow(/neighbours/);
    expect(() => Graph.fromData({ 0: { 1: { start: 9, end: 1 } } })).toThrow(/edge/);
    expect(() => Graph.fromAggregation(corpusChain(), true, -1)).toThrow(/tolerance/);
  });
});
