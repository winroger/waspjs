/** WaspJS — Aggregation state and entry points. GH counterpart: src/wasp/core/aggregation.py. */
import { ModelError } from '../contracts/results.js';
import { Graph } from './graph.js';
import { readAggregation, writeAggregation } from './transport/aggregationModel.js';
import { readPlacementData, writePlacementData } from './transport/placementData.js';
import * as batchPlacement from './aggregationBatchPlacement.js';
import * as editing from './aggregationEditing.js';
import * as growth from './aggregationGrowth.js';
import * as placement from './aggregationPlacement.js';
import * as queries from './aggregationQueries.js';
import { ruleIndexFor } from './ruleIndex.js';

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
    /** @type {Record<string, Part>} Base definitions by name */
    this.parts = {};
    for (const part of parts) this.parts[part.name] = part;
    this.rules = rules;
    /** @type {Part[]} Placed Parts in sequence order */
    this.aggregatedParts = [];
    this.graph = new Graph();
    this.mode = mode;
    this.collisionCheck = true;
    /** @internal @private See collisionPolicy. @type {'enforce'|'off'} */
    this._collisionPolicy = 'enforce';
    /** @type {Part[]} Parts removed by the last removal edit */
    this.removedParts = [];
    /** @internal @private Unknown record keys, including field and catalog, written back unchanged. */
    this._extraData = {};
    /** @internal @private Unknown placement-record keys, written back by toPlacementData. */
    this._placementExtraData = {};
    this.randomSeed = randomSeed === null ? Date.now() : randomSeed;
    this.randomFn = growth.createRandom(this.randomSeed);
    /** @type {Set<string>|null} When non-null, only these part names may be placed randomly. */
    this.activePartTypes = null;
    /** @internal @private Monotonic ID counter; an unsafe value means allocation is exhausted. */
    this._nextId = 0;
    /**
     * @internal @private RuleIndex checked once for a growth batch, with the rules
     * array it indexes; null outside a batch.
     * @type {{rules: Rule[], index: RuleIndex}|null}
     */
    this._batchRuleIndex = null;
  }

  /**
   * Reconstruct Full/Light core data, validate placed state and restore the graph.
   * As in GH, a placed record with inline geometry is read without its base and
   * needs its own collider; other records rebuild geometry and collider from the
   * base. The random cursor is not restored. Compatibility limitation: field,
   * catalog, global_constraints and mode are kept and written back unchanged, but
   * not evaluated; compact Save/Load data is rejected.
   * @param {import('../types/index.js').AggregationData} data
   * @returns {Aggregation}
   * @throws {ModelError} Payload or placed state is invalid or outside the supported
   *   subset; a record error's path starts with the record (`parts[2].dim`,
   *   `aggregated_parts["7"].collider`), as in validateAggregationData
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
   * working copy that holds the same array. It is rebuilt when `rules` is replaced,
   * changes length or holds a different Rule object at any position. For a mutable
   * array each access checks this in one pass over the array (1–2 ms per million
   * rules); a growth batch or an edit checks it once. A frozen array
   * (`Object.freeze(rules)`) cannot change, so access is constant time: freeze the
   * rules array of a shared catalog for fast repeated access. Edits of Rule
   * endpoints in place are not detected: replace the Rule or assign a new array.
   * Placement and import reset rule tables through it, so an app with a large rule
   * set pays one indexing pass instead of a scan per placed Part.
   * JS-specific view.
   * @returns {RuleIndex}
   */
  get ruleIndex() {
    return ruleIndexFor(this.rules);
  }

  /**
   * Runtime collision policy for placement, queries and editing, not serialized:
   * 'enforce' rejects colliding placements while collisionCheck (GH coll_check) is
   * true; 'off' skips the check without changing the stored flag. 'enforce' by default.
   * JS-specific: lets an app show collisions instead of rejecting them.
   * @returns {'enforce'|'off'}
   */
  get collisionPolicy() {
    return this._collisionPolicy;
  }

  /**
   * @param {'enforce'|'off'} value
   * @throws {ModelError} invalid_option for any other value; the policy is unchanged
   */
  set collisionPolicy(value) {
    if (value !== 'enforce' && value !== 'off')
      throw new ModelError(
        `Unknown collision policy: ${String(value)}`,
        'invalid_option',
        'collisionPolicy'
      );
    this._collisionPolicy = value;
  }

  /**
   * The numeric ID the next placed Part receives. IDs are allocated in increasing
   * order and never reused; only placeParts places a Part under an explicit ID the
   * caller chooses, and it moves this value beyond that ID. A working copy that
   * shares placed Parts or continues a session sets it from its source. JS-specific.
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
   * @throws {ModelError} cyclic_hierarchy when the parent chain is cyclic;
   *   unknown_part when it names a missing Part
   */
  getComponentIds(partId) {
    return queries.branchIds(this, partId, true);
  }

  /**
   * Sequence-order IDs of a Part's descendant branch, including the Part; unknown IDs
   * return []. JS-specific query.
   * @param {number|string} partId
   * @returns {Array<number|string>}
   */
  getBranchIds(partId) {
    return queries.branchIds(this, partId);
  }

  /**
   * Place the first Part by base definition name, without a collision check.
   * @param {string} partName
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  placeFirstPart(partName) {
    return placement.placeFirst(this, partName);
  }

  /**
   * Place a base definition at one open connection through an active rule,
   * as GH aggregate_rnd selects usable rules.
   * @param {number|string} parentPartId
   * @param {number} connectionId Open connection index on the parent
   * @param {string} partName Base definition name
   * @param {number} connectionBId Connection index on the new Part
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or
   *   diagnostics; unknown_connection when the rule names a connection the base Part lacks
   */
  placePartAtConnection(parentPartId, connectionId, partName, connectionBId) {
    return placement.placeAtConnection(this, parentPartId, connectionId, partName, connectionBId);
  }

  /**
   * Place an independent root at a cumulative positive-rigid pose; null keeps the base pose.
   * @param {string} partName Base definition name
   * @param {import('three').Matrix4|null} [transform=null]
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  placeDetachedPart(partName, transform = null) {
    return editing.placeDetached(this, partName, transform);
  }

  /**
   * Place a batch of Parts in one atomic edit, for example to rebuild an assembly
   * from stored poses and joints. A root entry is the named base definition at its
   * cumulative positive-rigid transform (null: base pose); a connected entry takes
   * its pose from its joint, as placePartAtConnection does, and needs an active rule
   * from the parent slot. A parent is a placed Part or an entry with an explicit ID,
   * in any entry order. Explicit IDs must not be held by a placed Part or another
   * entry; a numeric one moves nextId beyond it (never back), and entries without
   * an ID are then numbered from nextId in entry order. Collisions are checked per
   * collisionPolicy, against the placed Parts and the entries placed before (parents
   * first, then entry order). The placed state is checked once, after the batch: the
   * Parts placed before it need not be consistent on their own, and the graph is
   * rebuilt from parent links, as in every edit, so it may lack their nodes and
   * joints but must not hold other edges (unsupported_graph). A placed parent that
   * gains a child is replaced by a copy that shares its geometry, collider and
   * connections (reacquire it); the replaced Part object is not changed, so Parts
   * may be shared with another Aggregation. Nothing changes on failure.
   * JS-specific: GH places Parts one at a time.
   * @param {import('../types/index.js').PartPlacementEntry[]} entries Nonempty
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} The placed Parts in
   *   entry order, appended in that order after the existing Parts, or diagnostics
   *   with an entries[i] path: invalid_selection, invalid_option, unknown_part,
   *   invalid_id, duplicate_id, id_exhausted, cyclic_hierarchy, invalid_parent,
   *   invalid_transform, unknown_parent, inactive_connection, unknown_connection,
   *   no_matching_rule, collision; placed-state codes for the final check
   */
  placeParts(entries) {
    return batchPlacement.placeParts(this, entries);
  }

  /**
   * Commit one prepared Part: ID, parent joint, slot occupancy and graph.
   * @internal
   * @private
   * @returns {Part}
   * @throws {ModelError} id_exhausted
   */
  _registerPart(part, parent = null, connectionId = null, childConnectionId = null) {
    return placement.registerPart(this, part, parent, connectionId, childConnectionId);
  }

  /**
   * Whether another numeric ID can be allocated. JS-specific guard: Python integers
   * have no safe-integer limit.
   * @internal
   * @private
   * @returns {boolean}
   */
  _canAllocateId() {
    return Number.isSafeInteger(this._nextId);
  }

  /**
   * Whether the collision policy blocks a placement candidate.
   * @internal
   * @private
   * @returns {boolean}
   */
  _checkCollision(candidate, obstacles) {
    return placement.checkCollision(this, candidate, obstacles);
  }

  /**
   * Try to add num random Parts.
   * GH counterpart: aggregate_rnd(num, use_catalog=False), always as mode 0.
   * @param {number} num Number to add, not a target total
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').GrowthProgress>} Progress and optional stop warning
   */
  aggregateRandom(num) {
    return growth.growRandom(this, num);
  }

  /**
   * Append a random seed Part, applying the active type filter. The seed bypasses
   * collision checks.
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  addFirstPartToAggregation() {
    return growth.addFirstRandomPart(this);
  }

  /**
   * Try one random placement, or seed an empty aggregation. Updates parenting,
   * occupancy and graph on success; stops without placing when rules or geometry
   * block progress. A drawn rule that collides, or names a Part or connection the
   * base definitions lack, is skipped and another one drawn.
   * GH-Wasp difference: GH aggregate_rnd raises on a rule with a missing endpoint.
   * @returns {import('../types/index.js').WorkflowResult<Part>} Registered Part or diagnostics
   */
  addPartToAggregation() {
    return growth.addRandomPart(this);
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
    return editing.removeBranch(this, partId);
  }

  /**
   * Split a parent joint without moving either resulting component.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Detached root or diagnostics
   */
  disconnectPart(partId) {
    return editing.editAssembly(this, (context) => editing.detach(context, partId));
  }

  /**
   * Remove only this Part; its surviving children become roots.
   * @param {number|string} partId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Removed Part or diagnostics
   */
  removePartOnly(partId) {
    return editing.removeOnly(this, partId);
  }

  /**
   * Apply delta × previous pose once to the union of the selected whole components.
   * @param {Array<number|string>} partIds Nonempty selection; duplicates are ignored
   * @param {import('three').Matrix4} delta Positive-rigid world delta
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} Moved Parts or diagnostics
   */
  transformComponents(partIds, delta) {
    return editing.moveComponents(this, partIds, delta);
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
    return editing.attachComponent(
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
    return editing.extractFragment(this, partIds);
  }

  /**
   * Insert an extracted fragment with fresh IDs, using matching base definitions.
   * Rule tables are rebuilt from the current rules.
   * @param {import('../types/index.js').AssemblyFragment} fragment Value from extractFragment
   * @param {import('three').Matrix4} [delta] Positive-rigid world offset; identity by default
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').FragmentInsertion>}
   */
  insertFragment(fragment, delta) {
    return editing.insertFragment(this, fragment, delta);
  }

  /**
   * Return all open connection slots across placed Parts.
   * Each rules array holds the usable entries selected by activeRules. Arrays are
   * new; Plane and Rule objects are live references. Slots are not changed.
   * @returns {OpenConnection[]}
   */
  getOpenConnections() {
    return queries.collectOpenConnections(this.aggregatedParts);
  }

  /**
   * Return the open connection slots of one placed Part; unknown IDs return [].
   * JS-specific query with the getOpenConnections() result shape.
   * @param {number|string} parentPartId
   * @returns {OpenConnection[]}
   */
  getOpenConnectionsForPart(parentPartId) {
    return queries.partOpenConnections(this, parentPartId);
  }

  /**
   * Return every collision-free placement of a base definition at open slots.
   * ruleIndex indexes the complete rulesTable; transformedPart is built on first access.
   * @param {string} partName
   * @returns {PlacementOption[]}
   */
  getValidPlacementsForPart(partName) {
    return queries.collectValidPlacements(this, partName, this.aggregatedParts);
  }

  /**
   * Return the collision-free placements of a base definition at one parent's open slots.
   * @param {string} partName
   * @param {number|string} parentPartId
   * @returns {PlacementOption[]}
   */
  getValidPlacementsAtParent(partName, parentPartId) {
    return queries.validPlacementsAt(this, partName, parentPartId);
  }

  /**
   * Return the collision-free placements of a base definition at one open slot.
   * @param {string} partName
   * @param {number|string} parentPartId
   * @param {number} connectionId
   * @returns {PlacementOption[]}
   */
  getValidPlacementsAtConnection(partName, parentPartId, connectionId) {
    return queries.validPlacementsAt(this, partName, parentPartId, [connectionId]);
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
   * @throws {ModelError} invalid_option (path connectionsOnly, tolerance or customGraph)
   *   for an invalid argument; invalid_plane for a nonfinite connection origin
   */
  checkBlockedConnections(part, connectionsOnly = false, customGraph = null, tolerance = 0.002) {
    return queries.freeConnections(this, part, connectionsOnly, customGraph, tolerance);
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
   * @param {import('../types/index.js').ContactOptions} [options] Defaults: part null,
   *   tolerance 0.002, angleTolerance 1e-5, checkRules false
   * @returns {ConnectionContact[]} Sorted by first Part, first connection, then second
   *   Part in sequence order; without a part, firstId precedes secondId in sequence
   * @throws {ModelError} invalid_option for options that are not an object, an
   *   unknown key (path: the key) or an invalid value; invalid_plane for a nonfinite origin
   */
  getConnectionContacts(options = {}) {
    return queries.connectionContacts(this, options);
  }

  /**
   * Read-only pairwise collider blockage, independent of the collisionCheck flag.
   * Multi-variant results are directed availability checks, not every touching pair.
   * @returns {import('../types/index.js').CollisionReportEntry[]}
   */
  getCollisionReport() {
    return queries.collisionReport(this);
  }
}

/**
 * @import { Collider } from './collider.js'
 * @import { Part } from './part.js'
 * @import { Rule } from './rule.js'
 * @import { RuleIndex } from './ruleIndex.js'
 * @import { ConnectionContact, OpenConnection, PlacementOption } from '../types/index.js'
 */
