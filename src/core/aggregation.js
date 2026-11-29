/**
 * WaspJS — aggregation growth, graph state and reconstruction.
 * Upstream module: src/wasp/core/aggregation.py; intentional differences documented below.
 */
import { readAggregation, writeAggregation } from './transport/aggregationModel.js';
import { collectOpenConnections, collectValidPlacements } from './aggregationQueries.js';
import {
  branchIds,
  editAssembly,
  detach,
  placeDetached,
  removeOnly,
  moveComponents,
  attachComponent,
  extractFragment,
  insertFragment,
} from './aggregationEditing.js';
import { collisionReport } from './aggregationCollisions.js';
import { placementBlocked } from './geometry/placementCollision.js';
import {
  ModelError,
  isExpectedError,
  success,
  failure,
  growthResult,
} from '../contracts/results.js';

import { planeToPlane } from './geometry/transforms.js';
import { distanceToMesh } from './geometry/collision.js';
import { Graph } from './graph.js';

/**
 * Manages procedural aggregation of parts using connection rules and collision checks.
 */
export class Aggregation {
  /**
   * @param {string} name
   * @param {Part[]} parts
   * @param {Rule[]} rules
   * @param {number|null} [randomSeed=null]
   * @param {unknown} [mode=0] Stored GH mode, written back unchanged.
   *   Compatibility limitation: placement and growth always behave as mode 0.
   */
  // Construction and state
  constructor(name, parts, rules, randomSeed = null, mode = 0) {
    this.name = name;

    this.parts = {};
    parts.forEach((part) => {
      this.parts[part.name] = part;
    });

    this.rules = rules;
    this.aggregatedParts = [];
    this.graph = new Graph();
    this.mode = mode;
    this.collisionCheck = true;
    this.removedParts = [];
    /** @internal Unknown record keys, including field and catalog, written back unchanged. */
    this._extraData = {};

    // random seed
    this.randomSeed = randomSeed === null ? Date.now() : randomSeed;
    this.randomFn = createRng(this.randomSeed);

    /** @type {Set<string>|null} When non-null, only these part names may be placed randomly. */
    this.activePartTypes = null;

    /** Monotonic numeric ID counter; an unsafe next value means allocation is exhausted. */
    this._nextId = 0;
  }

  /**
   * Reconstruct Full/Light core data, validate placed state and restore the graph.
   * The random cursor is not restored. Compatibility limitation: field, catalog,
   * global_constraints and mode are kept and written back unchanged, but not
   * evaluated; compact Save/Load data is rejected.
   * @param {import('../types/index.js').AggregationData} data
   * @returns {Aggregation}
   * @throws {Error} Payload or placed state is invalid or outside the supported subset
   */
  // Transport entry points
  static fromData(data) {
    return readAggregation(Aggregation, data);
  }

  /**
   * Serialize Full/Light core state and graph.
   * Light omits per-instance display geometry and primary colliders; matching bases
   * remain embedded. Already placed attributes and kept Part records are retained.
   * @param {boolean} [includeAggrGeo=true]
   * @returns {import('../types/index.js').AggregationData}
   */
  toData(includeAggrGeo = true) {
    return writeAggregation(this, includeAggrGeo);
  }

  /**
   * Return the live placed-Parts array, not base definitions or a snapshot.
   * @returns {Part[]}
   */
  // Runtime inspection
  getParts() {
    return this.aggregatedParts;
  }

  /**
   * Return reusable base definitions in object-value order, distinct from placed Parts.
   * The array is new; its Part objects are live references.
   * JS-specific query: GH components read aggregation.parts.values() directly.
   * @returns {Part[]}
   */
  getBaseParts() {
    return Object.values(this.parts);
  }

  /** JS extension: stable sequence-order IDs in a component; unknown ID returns [].
   * @param {number|string} partId
   * @returns {Array<number|string>}
   */
  getComponentIds(partId) {
    return branchIds(this, partId, true);
  }

  /** JS extension: stable sequence-order IDs in a descendant branch, including its root.
   * @param {number|string} partId
   * @returns {Array<number|string>}
   */
  getBranchIds(partId) {
    return branchIds(this, partId);
  }

  /** Place an independent root at a cumulative positive-rigid pose; null retains the base pose.
   * @param {string} partName Existing definition name
   * @param {import('three').Matrix4|null} [transform=null]
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered instance or diagnostics
   */
  placeDetachedPart(partName, transform = null) {
    return placeDetached(this, partName, transform);
  }

  /** Split a parent joint without moving either resulting component.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Detached root or diagnostics
   */
  disconnectPart(partId) {
    return editAssembly(this, (context) => detach(context, partId));
  }

  /** Remove only this vertex; surviving children become roots. Existing subtree removal is unchanged.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Removed Part or diagnostics
   */
  removePartOnly(partId) {
    return removeOnly(this, partId);
  }

  /** Apply delta × previous once to the union of selected whole components.
   * @param {Array<number|string>} partIds Nonempty selection; duplicates are ignored
   * @param {import('three').Matrix4} delta Positive-rigid world delta
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} Moved Parts or diagnostics
   */
  transformComponents(partIds, delta) {
    return moveComponents(this, partIds, delta);
  }

  /** Join existing components through explicit connection IDs, validating rerooting and geometry.
   * @param {number|string} sourcePartId Member of the component to move
   * @param {number} sourceConnectionId Open source endpoint
   * @param {number|string} parentPartId Member of a different component
   * @param {number} parentConnectionId Open destination endpoint
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} Moved Parts or diagnostics
   */
  attachComponent(sourcePartId, sourceConnectionId, parentPartId, parentConnectionId) {
    return attachComponent(
      this,
      sourcePartId,
      sourceConnectionId,
      parentPartId,
      parentConnectionId
    );
  }

  /** Copy exactly selected Parts into an owned runtime fragment, releasing boundary joints.
   * @param {Array<number|string>} partIds Nonempty exact selection
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').AssemblyFragment>}
   */
  extractFragment(partIds) {
    return extractFragment(this, partIds);
  }

  /** Insert an extracted runtime fragment using matching existing definitions and fresh IDs.
   * Returns { parts, idMap }; refreshes rule tables from current rules, not a runtime checkpoint.
   * @param {import('../types/index.js').AssemblyFragment} fragment Owned value from extractFragment
   * @param {import('three').Matrix4} [delta] Positive-rigid world offset; defaults to identity
   * @returns {import('../types/index.js').WorkflowResult<{parts:Part[],idMap:Map<number|string,number>}>}
   */
  insertFragment(fragment, delta) {
    return insertFragment(this, fragment, delta);
  }

  /** Read-only pairwise collider blockage, independent of the primary enforcement flag.
   * Multi-variant results are directed availability checks, not every touching surface pair.
   * @returns {object[]} Pair references and firstBlocked/secondBlocked flags
   */
  getCollisionReport() {
    return collisionReport(this);
  }

  /**
   * Adjust toward a target count and update the supplied viewer after each edit.
   * A viewer is required when an edit succeeds. Growth can stop below the target;
   * inspect value.count/completed/reason for progress and diagnostics for an explanation.
   * Shrinking removes the last leaf in current sequence order, preserving ancestors.
   * @param {number} newCount Requested total number of placed Parts
   * @param {{addEntity: function(Part): void, removeEntity: function(Part): void}} waspVisualization
   * @returns {Promise<import('../types/index.js').WorkflowResult<import('../types/index.js').AdjustmentProgress>>}
   */
  // Target adjustment and host coordination
  async modifyParts(newCount, waspVisualization) {
    if (!Number.isSafeInteger(newCount) || newCount < 0)
      return failure('invalid_count', 'Target must be a nonnegative safe integer', 'target');
    const added = [],
      removed = [];
    let reason = null;
    while (this.getParts().length < newCount) {
      const result = this.addPartToAggregation();
      if (result.value === null) {
        reason = result.diagnostics[0];
        break;
      }
      added.push(result.value);
      waspVisualization.addEntity(result.value);
    }
    while (this.getParts().length > newCount) {
      const parts = this.getParts();
      const parentIds = new Set(parts.map((part) => part.parent));
      const leaf = [...parts].reverse().find((part) => !parentIds.has(part.id));
      if (!leaf) {
        reason = { code: 'invalid_hierarchy', message: 'No removable leaf exists' };
        break;
      }
      const result = this.removePartFromAggregation(leaf.id);
      if (result.value === null) {
        reason = result.diagnostics[0];
        break;
      }
      removed.push(...result.value);
      for (const part of result.value) waspVisualization.removeEntity(part);
    }
    return success(
      {
        target: newCount,
        count: this.getParts().length,
        added,
        removed,
        completed: this.getParts().length === newCount,
        reason: reason?.code ?? null,
      },
      reason ? [{ ...reason, severity: 'warning', path: reason.path ?? '' }] : []
    );
  }

  /**
   * Commit one prepared candidate. Owns registration, IDs, parenting, graph and
   * occupancy for all placement strategies. @internal
   */
  // Shared registration
  _registerPart(part, parent = null, connectionId = null, childConnectionId = null) {
    if (!this._canAllocateId()) throw new ModelError('Part ID range exhausted', 'id_exhausted');
    part.resetPart(this.rules);
    if (parent)
      part.activeConnections = part.activeConnections.filter((id) => id !== childConnectionId);
    part.id = this._nextId++;
    if (parent) {
      parent.children.push(part.id);
      part.parent = parent.id;
      part.connOnParent = connectionId;
      part.connToParent = childConnectionId;
      parent.activeConnections = parent.activeConnections.filter((id) => id !== connectionId);
    }
    this.aggregatedParts.push(part);
    this.graph.addNode(part.id);
    if (parent) this.graph.addEdge(parent.id, part.id, connectionId, childConnectionId);
    return part;
  }

  /**
   * JS-specific runtime guard: Python integers do not have JS's safe-integer limit.
   * Stop before draws or registration rather than reusing/renumbering IDs.
   * This is an allocation invariant, not authoring validation. @internal
   * @returns {boolean}
   */
  _canAllocateId() {
    return Number.isSafeInteger(this._nextId);
  }

  /**
   * Try to add num Parts.
   * GH counterpart: aggregate_rnd(num, use_catalog=False), always as mode 0.
   * @param {number} num Number to add, not a target total
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').GrowthProgress>} Progress and optional stop warning
   */
  aggregateRandom(num) {
    if (!Number.isSafeInteger(num) || num < 0)
      return failure('invalid_count', 'Growth count must be a nonnegative safe integer', 'count');
    let added = 0;
    while (added < num) {
      const result = this.addPartToAggregation();
      if (result.value === null) {
        const diagnostic = result.diagnostics[0];
        const normalStop = ['id_exhausted', 'no_available_part', 'no_valid_placement'].includes(
          diagnostic.code
        );
        if (added === 0 && !normalStop) return result;
        return growthResult(num, added, diagnostic.code, diagnostic.message);
      }
      added++;
    }
    return growthResult(num, added);
  }

  /**
   * GH counterpart: aggregation.py::check_blocked_connections. Return FREE connection
   * indices without changing slots, rules, geometry or the graph. The default mode
   * checks origins against other Parts' display surfaces; connectionsOnly checks
   * all other connection origins, independent of normals, types and rules.
   * A custom graph takes precedence and closes its outgoing conn_start indices.
   * Same-ID Parts are skipped. Strict distance < tolerance uses model units.
   * GH-Wasp difference: repeated contacts close an index once instead of raising
   * when the Python list-removal path encounters it on several neighbouring Parts.
   * @param {Part} part Placed Part with the aggregation's ID convention
   * @param {boolean} [connectionsOnly=false] Compare origins instead of display surfaces
   * @param {Graph|null} [customGraph=null] Use outgoing graph connections instead of geometry
   * @param {number} [tolerance=0.002] Model units; pinned reference-run GH tolerance
   * @returns {number[]} Free indices into part.connections, not Connection.id values
   */
  // Geometric inspection
  checkBlockedConnections(part, connectionsOnly = false, customGraph = null, tolerance = 0.002) {
    if (typeof connectionsOnly !== 'boolean')
      throw new ModelError('Expected a boolean connectionsOnly flag');
    if (!Number.isFinite(tolerance) || tolerance < 0)
      throw new ModelError('Invalid connection tolerance');
    if (customGraph !== null) {
      if (!(customGraph instanceof Graph)) throw new ModelError('Expected a Graph');
      const closed = new Set(
        Object.values(customGraph.graphDictionary[part.id] || {}).map((edge) => edge.conn_start)
      );
      return part.connections.flatMap((_, index) => (closed.has(index) ? [] : [index]));
    }
    const others = this.aggregatedParts.filter((other) => other.id !== part.id);
    return part.connections.flatMap((connection, index) => {
      const origin = connection.plane.origin;
      if (!origin.toArray().every(Number.isFinite))
        throw new ModelError('Invalid connection origin');
      const blocked = others.some((other) =>
        connectionsOnly
          ? other.connections.some((candidate) => {
              const otherOrigin = candidate.plane.origin;
              if (!otherOrigin.toArray().every(Number.isFinite))
                throw new ModelError('Invalid connection origin');
              return origin.distanceTo(otherOrigin) < tolerance;
            })
          : distanceToMesh(origin, other.geo) < tolerance
      );
      return blocked ? [] : [index];
    });
  }

  /**
   * Append a randomly chosen seed Part, applying the active type filter.
   * The seed bypasses collision checks.
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  // Random placement strategies
  addFirstPartToAggregation() {
    try {
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      const names = Object.keys(this.parts).filter(
        (name) => !this.activePartTypes || this.activePartTypes.has(name)
      );
      if (!names.length)
        return failure('no_available_part', 'No Part type is available for random seeding');
      const name = randomChoice(this.randomFn, names);
      return success(this._registerPart(this.parts[name].copy()));
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Try one random placement, or seed an empty aggregation.
   * Updates parenting, occupancy and graph on success; may stop without
   * placing when available rules or geometry block progress.
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  addPartToAggregation() {
    try {
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      if (!this.aggregatedParts.length) return this.addFirstPartToAggregation();
      for (let attempts = 0; attempts < 1000; attempts++) {
        const parent =
          this.aggregatedParts[randomInt(this.randomFn, 0, this.aggregatedParts.length - 1)];
        if (!parent.activeConnections.length) continue;
        const connectionId = randomChoice(this.randomFn, parent.activeConnections);
        const connection = parent.connections[connectionId];
        if (!connection.activeRules.length) continue;
        const rule = connection.rulesTable[randomChoice(this.randomFn, connection.activeRules)];
        if (!rule || (this.activePartTypes && !this.activePartTypes.has(rule.partB))) continue;
        const placed = this.placePartAtConnection(
          parent.id,
          connectionId,
          rule.partB,
          rule.connectionB
        );
        if (placed.value !== null) return placed;
        if (placed.diagnostics[0].code !== 'collision') return placed;
      }
      return failure('no_valid_placement', 'No valid rule found after 1000 attempts');
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Remove a part and its dependent descendants, retaining unrelated branches.
   * GH-Wasp difference: GH remove_elements trims a sequence and resets every part;
   * this JS ID-based operation cleans parenting without reopening occupied slots.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part[]>} Actually removed Parts or domain diagnostics
   */
  // Removal
  removePartFromAggregation(partId) {
    try {
      const partToRemove = this.aggregatedParts.find((part) => part.id === partId);
      if (!partToRemove) return failure('unknown_part', 'Part to remove was not found', 'partId');
      const removed = new Set([partId]);
      // Follow parent links rather than trusting caller-maintained children arrays.
      let size;
      do {
        size = removed.size;
        for (const part of this.aggregatedParts) if (removed.has(part.parent)) removed.add(part.id);
      } while (size !== removed.size);
      this.removedParts = this.aggregatedParts.filter((part) => removed.has(part.id));
      for (const part of this.removedParts) {
        const parent = this.aggregatedParts.find((p) => p.id === part.parent && !removed.has(p.id));
        if (parent) {
          parent.children = parent.children.filter((id) => !removed.has(id));
          if (!parent.activeConnections.includes(part.connOnParent))
            parent.activeConnections.push(part.connOnParent);
        }
        this.graph.removeNode(part.id);
      }
      for (let i = this.aggregatedParts.length - 1; i >= 0; i--) {
        if (removed.has(this.aggregatedParts[i].id)) this.aggregatedParts.splice(i, 1);
      }
      return success([...this.removedParts]);
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Check an already placed candidate's primary collider, as in GH mode 0.
   * @param {Part} partTrans
   * @returns {boolean}
   */
  _checkCollision(partTrans) {
    // GH-Wasp difference: retain JS's surface-only placement contract, without
    // GH's additional center-overlap gate. coll_check=false bypasses the check.
    // Test every existing collider: JS dim is derived from display geometry and
    // is not a safe radius for off-center or larger explicit collider meshes.
    return this.collisionCheck && placementBlocked(partTrans, this.aggregatedParts);
  }

  /**
   * Place the first part in the aggregation by name (for manual mode).
   * @param {string} partName
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  placeFirstPart(partName) {
    try {
      if (this.aggregatedParts.length > 0) {
        return failure('not_empty', 'Aggregation is not empty');
      }
      if (!Object.hasOwn(this.parts, partName)) {
        return failure('unknown_part', `Part "${partName}" not found in catalog`);
      }
      const catalogPart = this.parts[partName];
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      return success(this._registerPart(catalogPart.copy()));
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Place a specific part at a specific connection (deterministic, for manual mode).
   * Selects usable rules through activeRules, as GH aggregate_rnd does.
   * @param {number|string} parentPartId
   * @param {number} connectionId
   * @param {string} partName
   * @param {number} connectionBId
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  placePartAtConnection(parentPartId, connectionId, partName, connectionBId) {
    try {
      const parentPart = this.aggregatedParts.find((p) => p.id === parentPartId);
      if (!parentPart) return failure('unknown_parent', 'Parent part not found');
      if (!parentPart.activeConnections.includes(connectionId)) {
        return failure('inactive_connection', 'Connection is not active on parent');
      }

      const conn = parentPart.connections[connectionId];
      if (!Object.hasOwn(this.parts, partName))
        return failure('unknown_part', `Part "${partName}" not found in catalog`);
      const catalogPart = this.parts[partName];

      const rule = conn.activeRules
        .map((i) => conn.rulesTable[i])
        .find((r) => r && r.partB === partName && r.connectionB === connectionBId);
      if (!rule) return failure('no_matching_rule', 'No matching rule for this placement');
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');

      const startingPlane = catalogPart.connections[connectionBId].flipPlane;
      const targetPlane = parentPart.connections[connectionId].plane;
      const orientTransform = planeToPlane(startingPlane, targetPlane);
      if (!orientTransform) return failure('placement_failed', 'Transform computation failed');

      const partTrans = catalogPart.transform(orientTransform);
      if (!partTrans) return failure('placement_failed', 'Part transform failed');

      if (this._checkCollision(partTrans)) {
        return failure('collision', 'Collision detected');
      }

      return success(this._registerPart(partTrans, parentPart, connectionId, connectionBId));
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Return all open (unused) connections across aggregated parts.
   * Each rules array contains usable entries selected by activeRules. Arrays are new;
   * Plane and Rule objects remain live references. Does not prune connection state.
   * @returns {Array<{partId: number|string, connectionId: number, plane: import('./plane.js').Plane, type: string, rules: Array}>}
   */
  getOpenConnections() {
    return collectOpenConnections(this.aggregatedParts);
  }

  /**
   * Inspect active connection slots on one placed Part using exact ID matching.
   * JS-specific query: GH reads these fields directly, without this result shape.
   * Rules are selected by activeRules, as in getOpenConnections(). Result and rules
   * arrays are new; Plane and Rule objects remain live references. Does not prune slots.
   * @param {number|string} parentPartId
   * @returns {Array<{partId: number|string, connectionId: number, plane: import('./plane.js').Plane, type: string, rules: Array}>}
   */
  getOpenConnectionsForPart(parentPartId) {
    const part = this.aggregatedParts.find((part) => part.id === parentPartId);
    return collectOpenConnections(part ? [part] : []);
  }

  /**
   * Compute all valid placements for a given part type.
   * Returns positions where the part can be placed without collision.
   * Uses activeRules indices; ruleIndex refers to the complete rulesTable.
   * @param {string} partName
   * @returns {Array<{parentPartId: number|string, connectionId: number, partName: string, connectionBId: number, ruleIndex: number, transform: import('three').Matrix4, transformedPart: Part}>}
   */
  getValidPlacementsForPart(partName) {
    return collectValidPlacements(this, partName, this.aggregatedParts);
  }

  /**
   * Compute valid placements for a given part type, scoped to a single parent part.
   * Limits the search to that parent's connection slots.
   * @param {string} partName
   * @param {number|string} parentPartId
   * @returns {Array<{parentPartId: number|string, connectionId: number, partName: string, connectionBId: number, ruleIndex: number, transform: import('three').Matrix4, transformedPart: Part}>}
   */
  getValidPlacementsAtParent(partName, parentPartId) {
    const parent = this.aggregatedParts.find((part) => part.id === parentPartId);
    return collectValidPlacements(this, partName, parent ? [parent] : []);
  }

  /**
   * Compute valid placements for a given part type at a single connection.
   * Only checks rules for one connection slot.
   * @param {string} partName
   * @param {number|string} parentPartId
   * @param {number} connectionId
   * @returns {Array<{parentPartId: number|string, connectionId: number, partName: string, connectionBId: number, ruleIndex: number, transform: import('three').Matrix4, transformedPart: Part}>}
   */
  getValidPlacementsAtConnection(partName, parentPartId, connectionId) {
    const parent = this.aggregatedParts.find((part) => part.id === parentPartId);
    if (
      !parent ||
      !parent.activeConnections.includes(connectionId) ||
      !parent.connections[connectionId]
    )
      return [];
    return collectValidPlacements(this, partName, [parent], [connectionId]);
  }

  /**
   * Set which part types are allowed for random aggregation.
   * Pass null or undefined to allow all parts.
   * @param {string[]|null} partNames
   * @returns {void}
   */
  setActivePartTypes(partNames) {
    this.activePartTypes = partNames ? new Set(partNames) : null;
  }
}

function randomChoice(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function randomInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function createRng(seed) {
  const normalizedSeed = (seed ?? Date.now()) >>> 0;
  return mulberry32(normalizedSeed);
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @typedef {import('./part.js').Part} Part */

/** @typedef {import('./rule.js').Rule} Rule */
