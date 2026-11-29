/** WaspJS — Aggregation state and entry points. GH counterpart: src/wasp/core/aggregation.py. */
import { ModelError, failure, success } from '../contracts/results.js';
import { placementBlocked } from './geometry/placementCollision.js';
import { planeToPlane } from './geometry/transforms.js';
import { Graph } from './graph.js';
import { readAggregation, writeAggregation } from './transport/aggregationModel.js';
import { readPlacementData, writePlacementData } from './transport/placementData.js';
import { attempt } from './aggregationResults.js';
import {
  connectParts,
  descendantIds,
  findPlacedPart,
  releaseConnection,
} from './aggregationState.js';
import {
  branchIds,
  collectOpenConnections,
  collectValidPlacements,
  collisionReport,
  connectionContacts,
  freeConnections,
} from './aggregationQueries.js';
import {
  addFirstRandomPart,
  addRandomPart,
  createRandom,
  growRandom,
} from './aggregationGrowth.js';
import {
  attachComponent,
  detach,
  editAssembly,
  extractFragment,
  insertFragment,
  moveComponents,
  placeDetached,
  removeOnly,
} from './aggregationEditing.js';
import { findActiveRule, ruleIndexFor } from './ruleIndex.js';

/**
 * Placed Parts grown from base definitions through directed rules, with collision checks.
 */
export class Aggregation {
  /**
   * @param {string} name
   * @param {Part[]} parts Base definitions, keyed by name
   * @param {Rule[]} rules
   * @param {number|null} [randomSeed=null] Null uses the current time
   * @param {unknown} [mode=0] Stored GH mode, written back unchanged.
   *   Compatibility limitation: placement and growth always behave as mode 0.
   */
  constructor(name, parts, rules, randomSeed = null, mode = 0) {
    this.name = name;
    this.parts = {};
    for (const part of parts) this.parts[part.name] = part;
    this.rules = rules;
    this.aggregatedParts = [];
    this.graph = new Graph();
    this.mode = mode;
    this.collisionCheck = true;
    /**
     * Runtime collision policy for placement and editing, not serialized:
     * 'enforce' rejects colliding placements while collisionCheck (GH coll_check) is
     * true; 'off' skips the check without changing the stored flag.
     * JS-specific: lets an app show collisions instead of rejecting them.
     * @type {'enforce'|'off'}
     */
    this.collisionPolicy = 'enforce';
    this.removedParts = [];
    /** @internal Unknown record keys, including field and catalog, written back unchanged. */
    this._extraData = {};
    /** @internal Unknown placement-record keys, written back by toPlacementData. */
    this._placementExtraData = {};
    this.randomSeed = randomSeed === null ? Date.now() : randomSeed;
    this.randomFn = createRandom(this.randomSeed);
    /** @type {Set<string>|null} When non-null, only these part names may be placed randomly. */
    this.activePartTypes = null;
    /** @internal Monotonic numeric ID counter; an unsafe next value means allocation is exhausted. */
    this._nextId = 0;
  }

  /**
   * Reconstruct Full/Light core data, validate placed state and restore the graph.
   * The random cursor is not restored. Compatibility limitation: field, catalog,
   * global_constraints and mode are kept and written back unchanged, but not
   * evaluated; compact Save/Load data is rejected.
   * @param {import('../types/index.js').AggregationData} data
   * @returns {Aggregation}
   * @throws {ModelError} Payload or placed state is invalid or outside the supported subset
   */
  static fromData(data) {
    return readAggregation(Aggregation, data);
  }

  /**
   * Serialize Full/Light core state and graph.
   * Light omits per-instance display geometry and primary colliders; matching bases
   * remain embedded. Placed attributes and kept Part records are retained.
   * @param {boolean} [includeAggrGeo=true]
   * @returns {import('../types/index.js').AggregationData}
   */
  toData(includeAggrGeo = true) {
    return writeAggregation(this, includeAggrGeo);
  }

  /**
   * Rebuild a project from a compact placement record (toPlacementData) and the
   * definitions it was saved against. Placed Parts are the named base definitions
   * transformed to their stored poses; geometry, colliders and connection frames are
   * derived, attributes too unless the record stores them. IDs, parent joints, open
   * slots and the ID allocator (next_id) are restored, so new Parts never reuse an
   * ID. Unknown top-level record keys are kept for toPlacementData; unknown
   * Part-entry keys are dropped. The random cursor is not restored: growth after a
   * reload restarts the sequence of rnd_seed. JS-specific format, not a GH reader.
   *
   * The result shares the definitions' base Part objects and rules array, as the
   * constructor keeps them, and copies their kept dataset records (field, catalog,
   * global_constraints and unknown keys). Load the definitions once, for example
   * with Aggregation.fromData on a catalog file, and reuse them for every record:
   * their fingerprint is computed once and cached. Placed Parts of the definitions
   * Aggregation are ignored.
   * @param {import('../types/index.js').PlacementData} record
   * @param {Aggregation} definitions Aggregation holding the base Parts and rules
   * @returns {Aggregation}
   * @throws {ModelError} unsupported_format for another format or version;
   *   definition_mismatch when the record's fingerprint differs from
   *   definitionFingerprint(definitions); missing_base, with the path of the first
   *   entry and every missing name in the message, when entries name Parts the
   *   definitions lack; other codes for malformed fields, a next_id that would reuse
   *   an ID, or an inconsistent placed state
   */
  static fromPlacementData(record, definitions) {
    return readPlacementData(Aggregation, record, definitions);
  }

  /**
   * Serialize the placed state as a compact placement record that refers to the
   * base Parts and rules by definitionFingerprint(this) instead of embedding them.
   * Parts are listed in sequence order with ID, base name, cumulative transform,
   * parent joint and open slots. children and attributes are written only when they
   * differ from what fromPlacementData derives (sequence-order children, base
   * attributes placed at the pose), and graph only when it differs from the
   * sequence graph. Full/Light toData output is unchanged by this format.
   * Compatibility limitation: a placed Part's dim, field and kept record keys come
   * from its base definition on reload; geometry and frames of Parts moved after
   * placement are re-derived from the stored pose and can differ in the last bits.
   * @returns {import('../types/index.js').PlacementData} Independent JSON record
   * @throws {ModelError} missing_base when a placed Part has no base definition
   */
  toPlacementData() {
    return writePlacementData(this);
  }

  /**
   * The RuleIndex of `rules`, built on first use and shared by every Aggregation and
   * working copy that holds the same array. It is rebuilt when `rules` is replaced or
   * changes length; after editing Rule endpoints in place, assign a new array.
   * Placement and import reset rule tables through it, so an app with a large rule
   * set pays one indexing pass instead of a scan per placed Part.
   * JS-specific view.
   * @returns {RuleIndex}
   */
  get ruleIndex() {
    return ruleIndexFor(this.rules);
  }

  /**
   * The numeric ID the next placed Part receives. IDs are allocated in increasing
   * order and never reused; a working copy that shares placed Parts or continues a
   * session sets it from its source. JS-specific.
   * @returns {number}
   */
  get nextId() {
    return this._nextId;
  }

  /**
   * @param {number} value Safe integer, not below the current next ID
   * @throws {ModelError} invalid_id when the value is not a safe integer or would
   *   allocate an ID again
   */
  set nextId(value) {
    if (!Number.isSafeInteger(value) || value < this._nextId)
      throw new ModelError(
        'Next ID must be a safe integer not below the current one',
        'invalid_id'
      );
    this._nextId = value;
  }

  /**
   * Return the live placed-Parts array, not base definitions or a snapshot.
   * @returns {Part[]}
   */
  getParts() {
    return this.aggregatedParts;
  }

  /**
   * Return base definitions in object-value order, distinct from placed Parts.
   * The array is new; its Part objects are live references.
   * JS-specific query: GH components read aggregation.parts.values() directly.
   * @returns {Part[]}
   */
  getBaseParts() {
    return Object.values(this.parts);
  }

  /**
   * Sequence-order IDs of the whole component containing a Part; unknown IDs return [].
   * JS-specific query.
   * @param {number|string} partId
   * @returns {Array<number|string>}
   * @throws {ModelError} The parent chain is cyclic or names a missing Part
   */
  getComponentIds(partId) {
    return branchIds(this, partId, true);
  }

  /**
   * Sequence-order IDs of a Part's descendant branch, including the Part; unknown IDs
   * return []. JS-specific query.
   * @param {number|string} partId
   * @returns {Array<number|string>}
   */
  getBranchIds(partId) {
    return branchIds(this, partId);
  }

  /**
   * Place the first Part by base definition name, without a collision check.
   * @param {string} partName
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  placeFirstPart(partName) {
    return attempt(() => {
      if (this.aggregatedParts.length > 0) return failure('not_empty', 'Aggregation is not empty');
      if (!Object.hasOwn(this.parts, partName))
        return failure('unknown_part', `Part "${partName}" has no base definition`);
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      return success(this._registerPart(this.parts[partName].copy()));
    });
  }

  /**
   * Place a base definition at one open connection through an active rule,
   * as GH aggregate_rnd selects usable rules.
   * @param {number|string} parentPartId
   * @param {number} connectionId Open connection index on the parent
   * @param {string} partName Base definition name
   * @param {number} connectionBId Connection index on the new Part
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  placePartAtConnection(parentPartId, connectionId, partName, connectionBId) {
    return attempt(() => {
      const parent = findPlacedPart(this, parentPartId);
      if (!parent) return failure('unknown_parent', 'Parent part not found');
      if (!parent.activeConnections.includes(connectionId))
        return failure('inactive_connection', 'Connection is not active on parent');
      if (!Object.hasOwn(this.parts, partName))
        return failure('unknown_part', `Part "${partName}" has no base definition`);
      const basePart = this.parts[partName];
      if (!findActiveRule(parent.connections[connectionId], partName, connectionBId))
        return failure('no_matching_rule', 'No matching rule for this placement');
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      const transform = planeToPlane(
        basePart.connections[connectionBId].flipPlane,
        parent.connections[connectionId].plane
      );
      const part = basePart.transform(transform);
      if (this._checkCollision(part)) return failure('collision', 'Collision detected');
      return success(this._registerPart(part, parent, connectionId, connectionBId));
    });
  }

  /**
   * Place an independent root at a cumulative positive-rigid pose; null keeps the base pose.
   * @param {string} partName Base definition name
   * @param {import('three').Matrix4|null} [transform=null]
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  placeDetachedPart(partName, transform = null) {
    return placeDetached(this, partName, transform);
  }

  /**
   * Commit one prepared Part: ID, parent joint, slot occupancy and graph. Shared by
   * every placement strategy.
   * @internal
   * @param {Part} part Prepared Part in its placed pose
   * @param {Part|null} [parent=null]
   * @param {number|null} [connectionId=null] Slot on the parent
   * @param {number|null} [childConnectionId=null] Slot on the new Part
   * @returns {Part}
   * @throws {ModelError} id_exhausted
   */
  _registerPart(part, parent = null, connectionId = null, childConnectionId = null) {
    if (!this._canAllocateId()) throw new ModelError('Part ID range exhausted', 'id_exhausted');
    part.resetPart(this.ruleIndex);
    part.id = this._nextId++;
    if (parent) connectParts(parent, connectionId, part, childConnectionId);
    this.aggregatedParts.push(part);
    this.graph.addNode(part.id);
    if (parent) this.graph.addEdge(parent.id, part.id, connectionId, childConnectionId);
    return part;
  }

  /**
   * Whether another numeric ID can be allocated. JS-specific guard: Python integers
   * have no safe-integer limit. Callers stop before random draws or registration
   * rather than reusing or renumbering IDs.
   * @internal
   * @returns {boolean}
   */
  _canAllocateId() {
    return Number.isSafeInteger(this._nextId);
  }

  /**
   * Check a candidate's primary collider against every placed Part, as in GH mode 0.
   * GH-Wasp difference: the JS surface-only contract has no GH center-overlap gate.
   * Every collider is tested, since JS dim comes from display geometry and is not a
   * safe radius for off-center or larger collider meshes. coll_check=false or the
   * 'off' collision policy skips it.
   * @internal
   * @param {Part|{collider: Collider, geo: import('three').Mesh}} candidate A placed
   *   Part, or a placement probe with the same collider and display mesh
   * @param {object} [obstacles] Obstacle cache of aggregatedParts for one query
   * @returns {boolean} True when blocked
   * @throws {ModelError} invalid_option for an unknown collisionPolicy
   */
  _checkCollision(candidate, obstacles) {
    if (this.collisionPolicy !== 'enforce' && this.collisionPolicy !== 'off')
      throw new ModelError(
        `Unknown collision policy: ${this.collisionPolicy}`,
        'invalid_option',
        'collisionPolicy'
      );
    return (
      this.collisionCheck &&
      this.collisionPolicy === 'enforce' &&
      placementBlocked(candidate, this.aggregatedParts, obstacles)
    );
  }

  /**
   * Try to add num random Parts.
   * GH counterpart: aggregate_rnd(num, use_catalog=False), always as mode 0.
   * @param {number} num Number to add, not a target total
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').GrowthProgress>} Progress and optional stop warning
   */
  aggregateRandom(num) {
    return growRandom(this, num);
  }

  /**
   * Append a random seed Part, applying the active type filter. The seed bypasses
   * collision checks.
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  addFirstPartToAggregation() {
    return addFirstRandomPart(this);
  }

  /**
   * Try one random placement, or seed an empty aggregation. Updates parenting,
   * occupancy and graph on success; stops without placing when rules or geometry
   * block progress.
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  addPartToAggregation() {
    return addRandomPart(this);
  }

  /**
   * Set which base definitions random growth may place; null or undefined allows all.
   * @param {string[]|null} partNames
   * @returns {void}
   */
  setActivePartTypes(partNames) {
    this.activePartTypes = partNames ? new Set(partNames) : null;
  }

  /**
   * Remove a Part and its descendants, keeping unrelated branches. The parent's
   * slot reopens; slots between removed Parts stay as they are.
   * GH-Wasp difference: GH remove_elements trims a sequence and resets every Part.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} Removed Parts or diagnostics
   */
  removePartFromAggregation(partId) {
    return attempt(() => {
      if (!findPlacedPart(this, partId))
        return failure('unknown_part', 'Part to remove was not found', 'partId');
      const removedIds = descendantIds(this, partId);
      this.removedParts = this.aggregatedParts.filter((part) => removedIds.has(part.id));
      for (const part of this.removedParts) {
        const parent =
          part.parent === null || removedIds.has(part.parent)
            ? null
            : findPlacedPart(this, part.parent);
        if (parent) {
          parent.children = parent.children.filter((id) => !removedIds.has(id));
          releaseConnection(parent, part.connOnParent);
        }
        this.graph.removeNode(part.id);
      }
      const kept = this.aggregatedParts.filter((part) => !removedIds.has(part.id));
      this.aggregatedParts.splice(0, this.aggregatedParts.length, ...kept);
      return success([...this.removedParts]);
    });
  }

  /**
   * Split a parent joint without moving either resulting component.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Detached root or diagnostics
   */
  disconnectPart(partId) {
    return editAssembly(this, (context) => detach(context, partId));
  }

  /**
   * Remove only this Part; its surviving children become roots.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Removed Part or diagnostics
   */
  removePartOnly(partId) {
    return removeOnly(this, partId);
  }

  /**
   * Apply delta × previous pose once to the union of the selected whole components.
   * @param {Array<number|string>} partIds Nonempty selection; duplicates are ignored
   * @param {import('three').Matrix4} delta Positive-rigid world delta
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} Moved Parts or diagnostics
   */
  transformComponents(partIds, delta) {
    return moveComponents(this, partIds, delta);
  }

  /**
   * Join two components through explicit connection IDs, checking rerooting rules
   * and geometry.
   * @param {number|string} sourcePartId Member of the component to move
   * @param {number} sourceConnectionId Open source slot
   * @param {number|string} parentPartId Member of a different component
   * @param {number} parentConnectionId Open destination slot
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

  /**
   * Copy exactly the selected Parts into an owned runtime fragment, reopening
   * boundary joints.
   * @param {Array<number|string>} partIds Nonempty exact selection
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').AssemblyFragment>}
   */
  extractFragment(partIds) {
    return extractFragment(this, partIds);
  }

  /**
   * Insert an extracted fragment with fresh IDs, using matching base definitions.
   * Rule tables are rebuilt from the current rules.
   * @param {import('../types/index.js').AssemblyFragment} fragment Value from extractFragment
   * @param {import('three').Matrix4} [delta] Positive-rigid world offset; identity by default
   * @returns {import('../types/index.js').WorkflowResult<{parts: Part[], idMap: Map<number|string, number>}>}
   */
  insertFragment(fragment, delta) {
    return insertFragment(this, fragment, delta);
  }

  /**
   * Return all open connection slots across placed Parts.
   * Each rules array holds the usable entries selected by activeRules. Arrays are
   * new; Plane and Rule objects are live references. Slots are not changed.
   * @returns {OpenConnection[]}
   */
  getOpenConnections() {
    return collectOpenConnections(this.aggregatedParts);
  }

  /**
   * Return the open connection slots of one placed Part; unknown IDs return [].
   * JS-specific query with the getOpenConnections() result shape.
   * @param {number|string} parentPartId
   * @returns {OpenConnection[]}
   */
  getOpenConnectionsForPart(parentPartId) {
    const part = findPlacedPart(this, parentPartId);
    return collectOpenConnections(part ? [part] : []);
  }

  /**
   * Return every collision-free placement of a base definition at open slots.
   * ruleIndex indexes the complete rulesTable; transformedPart is built on first access.
   * @param {string} partName
   * @returns {PlacementOption[]}
   */
  getValidPlacementsForPart(partName) {
    return collectValidPlacements(this, partName, this.aggregatedParts);
  }

  /**
   * Return the collision-free placements of a base definition at one parent's open slots.
   * @param {string} partName
   * @param {number|string} parentPartId
   * @returns {PlacementOption[]}
   */
  getValidPlacementsAtParent(partName, parentPartId) {
    const parent = findPlacedPart(this, parentPartId);
    return collectValidPlacements(this, partName, parent ? [parent] : []);
  }

  /**
   * Return the collision-free placements of a base definition at one open slot.
   * @param {string} partName
   * @param {number|string} parentPartId
   * @param {number} connectionId
   * @returns {PlacementOption[]}
   */
  getValidPlacementsAtConnection(partName, parentPartId, connectionId) {
    const parent = findPlacedPart(this, parentPartId);
    if (
      !parent ||
      !parent.activeConnections.includes(connectionId) ||
      !parent.connections[connectionId]
    )
      return [];
    return collectValidPlacements(this, partName, [parent], [connectionId]);
  }

  /**
   * GH counterpart: aggregation.py::check_blocked_connections. Return free connection
   * indices without changing slots, rules, geometry or the graph. The default mode
   * checks origins against other Parts' display surfaces; connectionsOnly checks
   * all other connection origins, independent of normals, types and rules.
   * A custom graph takes precedence and closes its outgoing conn_start indices.
   * Same-ID Parts are skipped. Strict distance < tolerance uses model units.
   * GH-Wasp difference: repeated contacts close an index once instead of raising
   * when the Python list-removal path meets it on several neighbouring Parts.
   * @param {Part} part Placed Part with the aggregation's ID convention
   * @param {boolean} [connectionsOnly=false] Compare origins instead of display surfaces
   * @param {Graph|null} [customGraph=null] Use outgoing graph connections instead of geometry
   * @param {number} [tolerance=0.002] Model units; pinned reference-run GH tolerance
   * @returns {number[]} Free indices into part.connections, not Connection.id values
   * @throws {ModelError} Invalid flag, tolerance, graph or connection origin
   */
  checkBlockedConnections(part, connectionsOnly = false, customGraph = null, tolerance = 0.002) {
    return freeConnections(this, part, connectionsOnly, customGraph, tolerance);
  }

  /**
   * Find connection frames of different placed Parts that coincide without being
   * joined to each other: origins closer than tolerance and opposing normals (Z axes)
   * within angleTolerance. Joints are parent links and graph edges at exactly those
   * two connections. Origins are spatially hashed, so the query is linear in the
   * number of connections for well-separated frames. Rotation variants that share
   * an origin each produce a contact; tangent (X axis) agreement is not checked.
   * With a part, only that Part's connections are matched against the placed Parts;
   * it may be an unplaced candidate, such as a placement option's transformedPart.
   * Same-ID Parts are skipped.
   * JS-specific query. It complements GH check_blocked_connections
   * (checkBlockedConnections), which closes indices by origin distance alone.
   * @param {object} [options]
   * @param {Part|null} [options.part=null] Match only this Part's connections
   * @param {number} [options.tolerance=0.002] Strict origin distance in model units
   * @param {number} [options.angleTolerance=1e-5] Radians between one normal and the
   *   reversed other
   * @param {boolean} [options.checkRules=false] Keep only pairs that a rule permits in
   *   either direction, by part names and connection indices in ruleIndex; Rule.active
   *   and per-slot activeRules are not consulted
   * @returns {ConnectionContact[]} Sorted by first Part, first connection, then second
   *   Part in sequence order; without a part, firstId precedes secondId in sequence
   * @throws {ModelError} invalid_option, or invalid_plane for a nonfinite origin
   */
  getConnectionContacts(options = {}) {
    return connectionContacts(this, options);
  }

  /**
   * Read-only pairwise collider blockage, independent of the collisionCheck flag.
   * Multi-variant results are directed availability checks, not every touching pair.
   * @returns {Array<{firstId: number|string, secondId: number|string, firstBlocked: boolean, secondBlocked: boolean}>}
   */
  getCollisionReport() {
    return collisionReport(this);
  }
}

/** @typedef {import('./collider.js').Collider} Collider */

/** @typedef {import('./aggregationQueries.js').OpenConnection} OpenConnection */

/** @typedef {import('../types/index.js').PlacementOption} PlacementOption */

/** @typedef {import('./part.js').Part} Part */

/** @typedef {import('./rule.js').Rule} Rule */

/** @typedef {import('./ruleIndex.js').RuleIndex} RuleIndex */

/** @typedef {import('../types/index.js').ConnectionContact} ConnectionContact */
