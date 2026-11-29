/** WaspJS — directed aggregation graph. GH counterpart: core/graph.py. */
import { ModelError } from '../contracts/results.js';
import { isRecord, readNested, splitRecord } from './transport/records.js';

/** Wire keys of a serialized edge; other edge keys are kept in Graph `_extraData`. @internal */
export const EDGE_KEYS = new Set(['start', 'end', 'conn_start', 'conn_end']);

/**
 * Stores part IDs and directed edges with their two connection indices.
 * `graphDictionary` is GH graph_dict: node ID → neighbour ID → runtime edge
 * `{ start, end, connStart, connEnd }`. Wire edges use conn_start/conn_end.
 */
export class Graph {
  /** Create an empty adjacency dictionary. */
  constructor() {
    /** @type {Record<string, Record<string, import('../types/index.js').GraphEdge>>} */
    this.graphDictionary = {};
    /** @internal @private Unknown wire edge keys by start and end node ID, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Read a GH adjacency dictionary without sharing its JSON objects.
   * @param {Record<string, Record<string, import('../types/index.js').GraphEdgeData>>} data
   * @returns {Graph}
   * @throws {ModelError} The dictionary, a neighbour record or an edge is malformed
   */
  static fromData(data) {
    if (!isRecord(data))
      throw new ModelError('Graph must be an adjacency dictionary', 'invalid_graph');
    const graph = new Graph();
    for (const [node, neighbours] of Object.entries(data)) {
      if (!isRecord(neighbours))
        throw new ModelError(
          `Invalid graph neighbours for ${node}`,
          'invalid_graph',
          `[${JSON.stringify(node)}]`
        );
      graph.addNode(node);
      for (const [end, edgeData] of Object.entries(neighbours)) {
        const path = `[${JSON.stringify(node)}][${JSON.stringify(end)}]`;
        const { known, extra } = readNested(path, () =>
          splitRecord(edgeData, EDGE_KEYS, 'graph edge')
        );
        if (
          String(known.start) !== node ||
          String(known.end) !== end ||
          !Number.isInteger(known.conn_start) ||
          !Number.isInteger(known.conn_end)
        ) {
          throw new ModelError(`Invalid graph edge ${node} -> ${end}`, 'invalid_graph', path);
        }
        setOwn(graph.graphDictionary[node], end, {
          start: known.start,
          end: known.end,
          connStart: known.conn_start,
          connEnd: known.conn_end,
        });
        if (Object.keys(extra).length) setOwn(edgeExtras(graph, node), end, extra);
      }
    }
    return graph;
  }

  /**
   * Serialize an independent snapshot of the adjacency dictionary.
   * GH-Wasp difference: GH returns its live dictionary.
   * @param {boolean} [useAttributes=false] GH graph attributes; not implemented
   * @returns {Record<string, Record<string, import('../types/index.js').GraphEdgeData>>}
   * @throws {ModelError} useAttributes is true
   */
  toData(useAttributes = false) {
    if (useAttributes) throw new ModelError('Graph attribute export is not implemented');
    const data = {};
    for (const [node, neighbours] of Object.entries(this.graphDictionary)) {
      const nodeExtras = ownValue(this._extraData, node) ?? {};
      setOwn(data, node, {});
      for (const [end, edge] of Object.entries(neighbours)) {
        setOwn(data[node], end, {
          ...globalThis.structuredClone(ownValue(nodeExtras, end) ?? {}),
          start: edge.start,
          end: edge.end,
          conn_start: edge.connStart,
          conn_end: edge.connEnd,
        });
      }
    }
    return data;
  }

  /**
   * Match GH Graph.from_aggregation: full mode compares connection origins,
   * not plane normals; sequence mode returns the aggregation's live graph.
   * @param {import('./aggregation.js').Aggregation} aggregation
   * @param {boolean} [fullGraph=true]
   * @param {number} [tolerance=0.002] In model units; pinned GH global default
   * @param {boolean} [filterByRules=false]
   * @param {import('./rule.js').Rule[]} [customRules=[]]
   * @returns {Graph}
   * @throws {ModelError} The tolerance is negative or non-finite
   */
  static fromAggregation(
    aggregation,
    fullGraph = true,
    tolerance = 0.002,
    filterByRules = false,
    customRules = []
  ) {
    if (!fullGraph) return aggregation.graph;
    if (!Number.isFinite(tolerance) || tolerance < 0)
      throw new ModelError('Invalid graph tolerance');
    const graph = new Graph();
    const rules = customRules.length ? customRules : aggregation.rules;
    for (const part of aggregation.aggregatedParts) {
      graph.addNode(part.id);
      const neighbours = aggregation.aggregatedParts.filter(
        (other) =>
          other.id !== part.id &&
          part.center.distanceTo(other.center) < part.dim + other.dim + tolerance
      );
      for (const [index, connection] of part.connections.entries()) {
        for (const other of neighbours) {
          for (const [otherIndex, otherConnection] of other.connections.entries()) {
            if (connection.plane.origin.distanceTo(otherConnection.plane.origin) >= tolerance)
              continue;
            if (
              filterByRules &&
              !rules.some(
                (rule) =>
                  rule.partA === part.name &&
                  rule.connectionA === index &&
                  rule.partB === other.name &&
                  rule.connectionB === otherIndex
              )
            )
              continue;
            graph.addEdge(part.id, other.id, index, otherIndex);
          }
        }
      }
    }
    return graph;
  }

  /**
   * Deep copy of the nodes, edges and kept edge keys.
   * @returns {Graph}
   */
  copy() {
    const graph = new Graph();
    for (const [node, neighbours] of Object.entries(this.graphDictionary)) {
      graph.addNode(node);
      for (const [end, edge] of Object.entries(neighbours))
        setOwn(graph.graphDictionary[node], end, { ...edge });
    }
    for (const [node, extras] of Object.entries(this._extraData))
      setOwn(graph._extraData, node, globalThis.structuredClone(extras));
    return graph;
  }

  /** @param {number|string} id @returns {void} */
  addNode(id) {
    if (!Object.hasOwn(this.graphDictionary, id)) setOwn(this.graphDictionary, id, {});
  }

  /**
   * Add a directed edge; an existing pair keeps its original connections.
   * @param {number|string} startId
   * @param {number|string} endId
   * @param {number} startConnection
   * @param {number} endConnection
   * @returns {void}
   */
  addEdge(startId, endId, startConnection, endConnection) {
    this.addNode(startId);
    if (!Object.hasOwn(this.graphDictionary[startId], endId)) {
      setOwn(this.graphDictionary[startId], endId, {
        start: startId,
        end: endId,
        connStart: startConnection,
        connEnd: endConnection,
      });
    }
  }

  /** @param {number|string} id @returns {void} */
  removeNode(id) {
    for (const dictionary of [this.graphDictionary, this._extraData]) {
      delete dictionary[id];
      for (const neighbours of Object.values(dictionary)) delete neighbours[id];
    }
  }

  /** @returns {number} Directed edge count, as in GH. */
  countEdges() {
    return Object.values(this.graphDictionary).reduce(
      (count, neighbours) => count + Object.keys(neighbours).length,
      0
    );
  }

  /** @returns {Array<number|string>} Numeric JSON keys are restored to integer IDs. */
  getNodes() {
    return Object.keys(this.graphDictionary).map((key) =>
      /^[+-]?\d+$/.test(key) ? Number(key) : key
    );
  }

  /**
   * Directed `[start, end]` ID pairs, flat or grouped per start node.
   * @overload
   * @param {true} [flatten=true]
   * @returns {Array<[number|string, number|string]>}
   */
  /**
   * @overload
   * @param {false} flatten
   * @returns {Array<Array<[number|string, number|string]>>}
   */
  /**
   * @overload
   * @param {boolean} flatten
   * @returns {Array<[number|string, number|string]>|Array<Array<[number|string, number|string]>>}
   */
  /**
   * @param {boolean} [flatten=true]
   * @returns {Array<[number|string, number|string]>|Array<Array<[number|string, number|string]>>}
   */
  getEdges(flatten = true) {
    const groups = Object.values(this.graphDictionary).map((neighbours) =>
      Object.values(neighbours).map((edge) => [edge.start, edge.end])
    );
    return flatten ? groups.flat() : groups;
  }

  /**
   * Runtime edge copies `{ start, end, connStart, connEnd }`, flat or grouped per
   * start node.
   * @overload
   * @param {true} [flatten=true]
   * @returns {GraphEdge[]}
   */
  /**
   * @overload
   * @param {false} flatten
   * @returns {GraphEdge[][]}
   */
  /**
   * @overload
   * @param {boolean} flatten
   * @returns {GraphEdge[]|GraphEdge[][]}
   */
  /**
   * @param {boolean} [flatten=true]
   * @returns {GraphEdge[]|GraphEdge[][]}
   */
  getEdgesAttributes(flatten = true) {
    const groups = Object.values(this.graphDictionary).map((neighbours) =>
      Object.values(neighbours).map((edge) => ({ ...edge }))
    );
    return flatten ? groups.flat() : groups;
  }
}

// Own data properties, so node IDs such as "__proto__" stay ordinary keys.
function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function ownValue(target, key) {
  return Object.hasOwn(target, key) ? target[key] : undefined;
}

function edgeExtras(graph, node) {
  if (!Object.hasOwn(graph._extraData, node)) setOwn(graph._extraData, node, {});
  return graph._extraData[node];
}

/** @import { GraphEdge } from '../types/index.js' */
