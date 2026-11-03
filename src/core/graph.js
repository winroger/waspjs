/**
 * WaspJS — directed aggregation graph.
 * Upstream module: src/wasp/core/graph.py. DisCo is outside the port scope.
 */
import { ModelError } from '../contracts/results.js';

// ==================== Graph ====================

/** Stores part IDs and directed edges with their two connection IDs. */
export class Graph {
  /**
   * Create an empty adjacency dictionary; graph-attribute support remains reserved.
   */
  constructor() {
    this.graphDictionary = {};
    // Reserved in GH; attribute-driven graph operations are not implemented.
    this.nodesAttributes = {};
    this.edgesAttributes = {};
  }

  /**
   * Read a GH adjacency dictionary without sharing its JSON objects.
   * @param {Record<string, Record<string, import('../types/index.js').GraphEdgeData>>} data
   * @returns {Graph}
   */
  static fromData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ModelError('Graph must be an adjacency dictionary');
    }
    const graph = new Graph();
    for (const [node, neighbours] of Object.entries(data)) {
      if (!neighbours || typeof neighbours !== 'object' || Array.isArray(neighbours)) {
        throw new ModelError(`Invalid graph neighbours for ${node}`);
      }
      graph.addNode(node);
      for (const [end, edge] of Object.entries(neighbours)) {
        if (
          !edge ||
          String(edge.start) !== node ||
          String(edge.end) !== end ||
          !Number.isInteger(edge.conn_start) ||
          !Number.isInteger(edge.conn_end)
        ) {
          throw new ModelError(`Invalid graph edge ${node} -> ${end}`);
        }
        Object.defineProperty(graph.graphDictionary[node], end, {
          value: globalThis.structuredClone(edge),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    return graph;
  }

  /** @param {boolean} [useAttributes=false] Reserved GH feature. @returns {Object} */
  toData(useAttributes = false) {
    if (useAttributes) throw new ModelError('Graph attribute export is not implemented');
    // GH-Wasp difference: export a snapshot rather than its live dictionary.
    return globalThis.structuredClone(this.graphDictionary);
  }

  /**
   * Match GH Graph.from_aggregation: full mode compares connection origins,
   * not plane normals; sequence mode returns the aggregation's live graph.
   * @param {import('./aggregation.js').Aggregation} aggregation
   * @param {boolean} [fullGraph=true]
   * @param {number} [tolerance=0.002] In model units; pinned GH global default.
   * @param {boolean} [filterByRules=false]
   * @param {import('./rule.js').Rule[]} [customRules=[]]
   * @returns {Graph}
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
      for (const [i, connection] of part.connections.entries()) {
        for (const other of neighbours) {
          for (const [j, otherConnection] of other.connections.entries()) {
            if (connection.plane.origin.distanceTo(otherConnection.plane.origin) >= tolerance)
              continue;
            if (
              filterByRules &&
              !rules.some(
                (rule) =>
                  rule.partA === part.name &&
                  rule.connectionA === i &&
                  rule.partB === other.name &&
                  rule.connectionB === j
              )
            )
              continue;
            graph.addEdge(part.id, other.id, i, j);
          }
        }
      }
    }
    return graph;
  }

  /** @param {number|string} id @returns {void} */
  addNode(id) {
    if (!Object.hasOwn(this.graphDictionary, id)) {
      Object.defineProperty(this.graphDictionary, id, {
        value: {},
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  /**
   * Add a directed edge; an existing pair retains its original attributes.
   * @param {number|string} startId
   * @param {number|string} endId
   * @param {number} startConnection
   * @param {number} endConnection
   * @returns {void}
   */
  addEdge(startId, endId, startConnection, endConnection) {
    this.addNode(startId);
    if (!Object.hasOwn(this.graphDictionary[startId], endId)) {
      Object.defineProperty(this.graphDictionary[startId], endId, {
        value: { start: startId, end: endId, conn_start: startConnection, conn_end: endConnection },
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  /** @param {number|string} id @returns {void} */
  removeNode(id) {
    delete this.graphDictionary[id];
    for (const neighbours of Object.values(this.graphDictionary)) delete neighbours[id];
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

  /** @param {boolean} [flatten=true] @returns {Array} Directed pairs, optionally grouped per node. */
  getEdges(flatten = true) {
    const groups = Object.values(this.graphDictionary).map((neighbours) =>
      Object.values(neighbours).map((edge) => [edge.start, edge.end])
    );
    return flatten ? groups.flat() : groups;
  }

  /** @param {boolean} [flatten=true] @returns {Array} Edge snapshots, optionally grouped per node. */
  getEdgesAttributes(flatten = true) {
    const groups = Object.values(this.graphDictionary).map((neighbours) =>
      globalThis.structuredClone(Object.values(neighbours))
    );
    return flatten ? groups.flat() : groups;
  }
}
