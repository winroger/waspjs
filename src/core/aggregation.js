/**
 * WaspJS — aggregation growth, graph state and reconstruction.
 * Upstream module: src/wasp/core/aggregation.py; intentional differences documented below.
 */
import { supportedMode } from './aggregationMode.js';
import {
  readAggregation,
  writeAggregation,
  writeCompactAggregation,
} from './transport/aggregationModel.js';
import { collectOpenConnections, collectValidPlacements } from './aggregationQueries.js';
import {
  branchIds,
  editAssembly,
  detach,
  placeDetached,
  removeOnly,
  moveComponents,
  componentAttachments,
  attachComponent,
  extractFragment,
  insertFragment,
  jointOrientations,
  orientJoint,
} from './aggregationEditing.js';
import { replacementPreview, replaceParts } from './aggregationReplacement.js';
import { collisionReport } from './aggregationCollisions.js';
import { placementCollider } from './geometry/placementCollision.js';
import {
  ModelError,
  isExpectedError,
  success,
  failure,
  growthResult,
} from '../contracts/results.js';

import { planeToPlane } from './geometry/transforms.js';
import { distanceToMesh } from './geometry/collision.js';
import { Collider } from './collider.js';
import { AdvancedPart } from './part.js';
import { PartCatalog } from './partCatalog.js';
import { Graph } from './graph.js';
import { Field } from './field.js';
import * as THREE from 'three';
import { Plane } from './plane.js';

/**
 * Manages procedural aggregation of parts using connection rules and collision checks.
 */
export class Aggregation {
  /**
   * @param {string} name
   * @param {Part[]} parts
   * @param {Rule[]} rules
   * @param {number|null} [randomSeed=null]
   * @param {0|1} [mode=0] Added after the existing seed argument.
   * @param {PartCatalog|null} [catalog=null] Remaining inventory; Mode 0 only, copied on input
   * @param {Field[]} [fields=[]] Independent scalar Fields; Mode 0 without inventory
   */
  // Construction and state
  constructor(name, parts, rules, randomSeed = null, mode = 0, catalog = null, fields = []) {
    this.name = name;

    this.parts = {};
    parts.forEach((part) => {
      this.parts[part.name] = part;
    });

    this.rules = rules;
    this.aggregatedParts = [];
    this.graph = new Graph();
    this.mode = supportedMode(mode);
    if (catalog !== null && !(catalog instanceof PartCatalog))
      throw new ModelError('Expected a PartCatalog inventory');
    this.catalog = catalog === null ? null : catalog.copy();
    this._configureFields(fields);
    this._getCatalog();
    this.collisionCheck = true;
    this.removedParts = [];
    this._extraData = {};

    // Derived Field queue, reconstructed from live slots rather than serialized.
    this.aggregationQueue = [];
    this.queueValues = [];
    this.queueCount = 0;
    this._fieldQueueDirty = true;
    this._fieldRevisions = [];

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
   * Supports Mode 0 and the additional-collider subset of Mode 1; catalogs require Mode 0.
   * Compact data needs loadAggregation() with external bases/rules. The random cursor
   * is not restored. Scalar Fields require Mode 0 without catalog; global constraints throw.
   * @param {import('../types/index.js').AggregationData} data
   * @returns {Aggregation}
   * @throws {Error} Payload or placed state is invalid or outside the supported subset
   */
  // Transport entry points
  static fromData(data) {
    return readAggregation(Aggregation, data);
  }

  /**
   * Serialize Full/Light core state with current catalog amounts and graph.
   * Light omits per-instance display geometry and primary colliders; matching bases
   * remain embedded. Already placed attributes/additional colliders are retained.
   * @param {boolean} [includeAggrGeo=true]
   * @returns {import('../types/index.js').AggregationData}
   */
  toData(includeAggrGeo = true) {
    return writeAggregation(this, includeAggrGeo);
  }

  /**
   * Serialize compact placed state requiring external base Parts and rules.
   * No graph, instance attributes, inventory or random cursor is carried in this format.
   * The compact loader accepts only unconstrained plain Parts with positive rigid transforms.
   * @returns {import('../types/index.js').AggregationFileData}
   * @throws {Error} An attached inventory catalog would be lost
   */
  toFileData() {
    return writeCompactAggregation(this);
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
   * Return reusable base definitions in object-value order, distinct from placed Parts
   * and PartCatalog inventory. The array is new; its Part objects are live references.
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
   * @param {THREE.Matrix4|null} [transform=null]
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
   * @param {THREE.Matrix4} delta Positive-rigid world delta
   * @returns {import('../types/index.js').WorkflowResult<Part[]>} Moved Parts or diagnostics
   */
  transformComponents(partIds, delta) {
    return moveComponents(this, partIds, delta);
  }

  /** Frame/rule-only attachment choices for any member of this component; no collision guarantee.
   * @param {number|string} partId
   * @returns {object[]} Independent transform choices; unknown ID gives []
   */
  getComponentAttachments(partId) {
    return componentAttachments(this, partId);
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
   * @param {THREE.Matrix4} [delta] Positive-rigid world offset; defaults to identity
   * @returns {import('../types/index.js').WorkflowResult<{parts:Part[],idMap:Map<number|string,number>}>}
   */
  insertFragment(fragment, delta) {
    return insertFragment(this, fragment, delta);
  }

  /** Frame/rule-only choices from explicit authored connection-ID arrays; defaults retain the current pair.
   * @param {number|string} partId Connected branch root
   * @param {{parentConnectionIds?:number[],childConnectionIds?:number[]}} [options={}]
   * @returns {object[]} Choices with world deltas; no collision guarantee
   */
  getJointOrientations(partId, options = {}) {
    return jointOrientations(this, partId, options);
  }

  /** Reorient a descendant branch at explicit authored parent/child connections.
   * @param {number|string} partId Connected branch root
   * @param {number} parentConnectionId
   * @param {number} childConnectionId
   * @returns {import('../types/index.js').WorkflowResult<Part>} Reoriented root or diagnostics
   */
  orientJoint(partId, parentConnectionId, childConnectionId) {
    return orientJoint(this, partId, parentConnectionId, childConnectionId);
  }

  /** Evaluate final replacement frames/stock without copying meshes. geometryChecked is always false.
   * @param {Map<number|string,string>} replacements Placed IDs to existing definition names
   * @param {import('../types/index.js').ReplacementOptions} [options={}]
   * @returns {import('../types/index.js').WorkflowResult<object>} Independent poses/frames or diagnostics
   */
  getReplacementPlan(replacements, options = {}) {
    return replacementPreview(this, replacements, options);
  }

  /** Atomically replace IDs with existing definition names and reflow affected components.
   * options: connectionMappings/rootAnchors Maps, fixedContacts, tolerances, allowTypeChange,
   * attributes ('instance' by default, or explicitly 'definition'). No library exchange.
   * @param {Map<number|string,string>} replacements Placed IDs to existing definition names
   * @param {import('../types/index.js').ReplacementOptions} [options={}]
   * @returns {import('../types/index.js').WorkflowResult<{parts:Part[],replacedIds:Array<number|string>,movedIds:Array<number|string>}>}
   */
  replaceParts(replacements, options = {}) {
    return replaceParts(this, replacements, options);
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
   * JS-specific invariant: an attached catalog always governs placement, including
   * manual calls and previews. GH's random method uses a separate use_catalog flag.
   * Catalog state is remaining inventory; importing placed parts does not debit it again.
   * @internal
   * @returns {PartCatalog|null}
   */
  // Inventory and shared registration
  _getCatalog() {
    if (this.catalog == null) return null;
    if (this.getFields().length)
      throw new ModelError('Field growth with inventory catalog is not implemented');
    if (!(this.catalog instanceof PartCatalog))
      throw new ModelError('Expected a PartCatalog inventory');
    if (this.mode !== 0)
      throw new ModelError('Inventory catalog is not implemented outside aggregation mode 0');
    if (this.catalog.parts.some((name) => !Object.hasOwn(this.parts, name)))
      throw new ModelError('Unknown inventory Part name');
    return this.catalog;
  }

  /** JS-specific nonmutating inventory gate shared by previews and placements. @internal */
  _catalogAllows(name) {
    return this._getCatalog()?.canConsume(name) ?? true;
  }

  /**
   * Commit one prepared candidate. Owns registration, IDs, stock, parenting, graph,
   * occupancy and queue invalidation for all placement strategies. @internal
   */
  _registerPart(part, parent = null, connectionId = null, childConnectionId = null) {
    if (!this._canAllocateId()) throw new ModelError('Part ID range exhausted', 'id_exhausted');
    const catalog = this._getCatalog();
    part.resetPart(this.rules);
    if (parent)
      part.activeConnections = part.activeConnections.filter((id) => id !== childConnectionId);
    catalog?.update(part.name, -1);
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
    this._fieldQueueDirty = true;
    return part;
  }

  /**
   * JS-specific runtime guard: Python integers do not have JS's safe-integer limit.
   * Stop before draws, queue edits or registration rather than reusing/renumbering IDs.
   * This is an allocation invariant, not authoring validation. @internal
   * @returns {boolean}
   */
  _canAllocateId() {
    return Number.isSafeInteger(this._nextId);
  }

  /**
   * Try to add num Parts; an attached inventory catalog always governs placement.
   * GH counterpart: aggregate_rnd(num, use_catalog=True) when a catalog is present.
   * @param {number} num Number to add, not a target total
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').GrowthProgress>} Progress and optional stop warning
   */
  aggregateRandom(num) {
    if (!Number.isSafeInteger(num) || num < 0)
      return failure('invalid_count', 'Growth count must be a nonnegative safe integer', 'count');
    try {
      supportedMode(this.mode);
      this._getCatalog();
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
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

  /** Configure independent scalar Fields without changing reusable Part metadata. @internal */
  // Scalar Fields and derived queue lifecycle
  _configureFields(fields) {
    if (!Array.isArray(fields) || fields.some((field) => !(field instanceof Field)))
      throw new ModelError('Expected an array of Fields');
    const names = fields.map((field) => field.name);
    if (
      names.some((name) => typeof name !== 'string' || !name.length) ||
      new Set(names).size !== names.length
    )
      throw new ModelError('Aggregation Field names must be unique nonempty strings');
    const owned = fields.map((field) => field.copy());
    // Integer-like dictionary keys enumerate numerically; configuration order is semantic.
    this._fieldNames = names;
    this.multipleFields = owned.length > 1;
    this.field = !owned.length
      ? null
      : this.multipleFields
        ? Object.fromEntries(owned.map((field) => [field.name, field]))
        : owned[0];
    this._assertFieldSupport();
    if (
      this.multipleFields &&
      Object.values(this.parts).some((part) => part.field != null && !names.includes(part.field))
    )
      throw new ModelError('Part references an unknown Field channel');
  }

  /** @returns {Field[]} New array of live scalar Field models, in configuration order. */
  getFields() {
    return this.field == null
      ? []
      : this.multipleFields
        ? this._fieldNames.map((name) => this.field[name])
        : [this.field];
  }

  /** Current first-pack boundary. Other modes remain protected even after loading. @internal */
  _assertFieldSupport() {
    if (this.getFields().length && this.mode !== 0)
      throw new ModelError('Scalar Fields are currently supported in aggregation mode 0 only');
    if (this.getFields().length && this.catalog != null)
      throw new ModelError('Field growth with inventory catalog is not implemented');
  }

  /** GH component default: an unassigned multi-channel Part uses the first Field. @internal */
  _fieldForPart(partName) {
    const fields = this.getFields();
    if (!fields.length) throw new ModelError('Aggregation has no scalar Field');
    if (!Object.hasOwn(this.parts, partName))
      throw new ModelError(`Unknown Part ${partName}`, 'unknown_part');
    const name = this.parts[partName].field;
    const field =
      !this.multipleFields || name == null
        ? fields[0]
        : Object.hasOwn(this.field, name)
          ? this.field[name]
          : null;
    if (!(field instanceof Field)) throw new ModelError(`Unknown Field channel for ${partName}`);
    return field;
  }

  /**
   * Rebuild the derived scalar queue from current active rules and slots.
   * GH counterpart: recompute_aggregation_queue. Exact IDs replace GH array indexing.
   * Use after direct edits to live rules/Parts; normal placement/removal invalidates automatically.
   * @returns {void}
   */
  recomputeAggregationQueue() {
    this._assertFieldSupport();
    const fields = this.getFields();
    fields.forEach((field) => field._requireValues());
    this.aggregationQueue = [];
    this.queueValues = [];
    this.queueCount = 0;
    for (const part of this.aggregatedParts) this.computeNextWithField(part);
    this._fieldRevisions = fields.map((field) => field.revision);
    this._fieldQueueDirty = false;
  }

  /**
   * Append scored attachments at one registered Part without cloning candidate geometry.
   * GH counterpart: compute_next_w_field; reverse traversal and bisect-left retain
   * oldest queued candidates first on equal scores. Boundary masks are baked values.
   * @param {Part} part Registered placed Part
   * @returns {void}
   */
  computeNextWithField(part) {
    this._assertFieldSupport();
    if (!this.aggregatedParts.includes(part))
      throw new ModelError('Field queue requires a registered Part');
    for (const connectionId of [...part.activeConnections].reverse()) {
      const connection = part.connections[connectionId];
      for (const ruleIndex of [...connection.activeRules].reverse()) {
        const rule = connection.rulesTable[ruleIndex];
        const base = Object.hasOwn(this.parts, rule?.partB) ? this.parts[rule.partB] : null;
        if (!base || (this.activePartTypes && !this.activePartTypes.has(base.name))) continue;
        const source = base.connections[rule.connectionB]?.flipPlane;
        if (!source) continue;
        const transform = planeToPlane(source, connection.plane);
        const center = base.center.clone().applyMatrix4(transform);
        const field = this._fieldForPart(base.name);
        if (!field.contains(center)) continue;
        const score = field.returnPtVal(center);
        let low = 0,
          high = this.queueValues.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (this.queueValues[mid] < score) low = mid + 1;
          else high = mid;
        }
        this.queueValues.splice(low, 0, score);
        this.aggregationQueue.splice(low, 0, {
          partName: base.name,
          parentPartId: part.id,
          connectionId,
          connectionBId: rule.connectionB,
          ruleIndex,
          transform,
          score,
        });
        this.queueCount++;
      }
    }
  }

  /**
   * Add up to count Parts in descending scalar priority, using ordinary placement validation.
   * GH counterpart: aggregate_field, no catalog in this first pack. The seed's mesh
   * centroid is aligned to the first maximum and oriented to its Field plane.
   * GH-Wasp difference: registered IDs/occupancy stay valid; no duplicate use of a slot.
   * @param {number} count Additional Parts, not a target total
   * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').GrowthProgress>} Progress or input diagnostics
   * @throws {Error} Unexpected programming or host errors
   */
  aggregateField(count) {
    if (this.mode !== 0) return failure('unsupported_mode', 'Scalar Field growth requires mode 0');
    if (this.catalog != null)
      return failure('unsupported_catalog', 'Field growth with inventory is not implemented');
    if (!Number.isSafeInteger(count) || count < 0)
      return failure('invalid_count', 'Growth count must be a nonnegative safe integer', 'count');
    const fields = this.getFields();
    if (!fields.length) return failure('missing_field', 'Aggregation has no scalar Field');
    if (fields.some((field) => !field.vals.length))
      return failure('unpopulated_field', 'Field has no scalar values');
    if (count > 0 && !this._canAllocateId())
      return growthResult(count, 0, 'id_exhausted', 'Part ID range exhausted');
    let added = 0;
    try {
      if (
        this._fieldQueueDirty ||
        fields.some((field, i) => field.revision !== this._fieldRevisions[i])
      )
        this.recomputeAggregationQueue();
      let attempts = 0;
      while (added < count) {
        if (!this._canAllocateId())
          return growthResult(count, added, 'id_exhausted', 'Part ID range exhausted');
        if (!this.aggregatedParts.length) {
          const names = Object.keys(this.parts).filter(
            (name) => !this.activePartTypes || this.activePartTypes.has(name)
          );
          if (!names.length)
            return growthResult(count, added, 'no_available_part', 'No eligible Field seed');
          const base = this.parts[randomChoice(this.randomFn, names)];
          const target = this._fieldForPart(base.name).returnHighestPt();
          const origin = new Plane(
            base.center,
            new THREE.Vector3(1, 0, 0),
            new THREE.Vector3(0, 0, 1)
          );
          const seed = base.transform(planeToPlane(origin, target));
          this._registerPart(seed);
          added++;
          this.computeNextWithField(seed);
          this._fieldQueueDirty = false;
          continue;
        }
        if (!this.queueCount)
          return growthResult(count, added, 'no_valid_placement', 'Field queue is exhausted');
        if (++attempts > count * 100)
          return growthResult(count, added, 'attempt_limit', 'Field attempt budget reached');
        const candidate = this.aggregationQueue.pop();
        this.queueValues.pop();
        this.queueCount--;
        // A queued parent may have been removed or its slot consumed by another attachment.
        const parent = this.aggregatedParts.find((part) => part.id === candidate.parentPartId);
        const connection = parent?.connections[candidate.connectionId];
        if (
          !parent?.activeConnections.includes(candidate.connectionId) ||
          !connection?.activeRules.includes(candidate.ruleIndex)
        )
          continue;
        const result = this.placePartAtConnection(
          candidate.parentPartId,
          candidate.connectionId,
          candidate.partName,
          candidate.connectionBId
        );
        if (result.value === null) continue;
        added++;
        this.computeNextWithField(result.value);
        this._fieldQueueDirty = false;
      }
      return growthResult(count, added);
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return added > 0
        ? growthResult(count, added, error.code, error.message)
        : failure(error.code, error.message, error.path ?? '');
    }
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
   * Append a randomly chosen seed Part, applying active type and inventory filters.
   * The seed bypasses collision checks. Consumes stock only when a Part is appended.
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  // Random placement strategies
  addFirstPartToAggregation() {
    try {
      supportedMode(this.mode);
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      const catalog = this._getCatalog();
      const names = Object.keys(this.parts).filter(
        (name) =>
          (!this.activePartTypes || this.activePartTypes.has(name)) &&
          (!catalog || catalog.canConsume(name))
      );
      if (!names.length)
        return failure('no_available_part', 'No Part type is available for random seeding');
      const name = catalog
        ? catalog.returnWeightedPart(this.randomFn, names)
        : randomChoice(this.randomFn, names);
      return success(this._registerPart(this.parts[name].copy()));
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Try one random placement, or seed an empty aggregation.
   * Updates parenting, occupancy, graph and inventory on success; may stop without
   * placing when available rules, geometry or stock block progress.
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  addPartToAggregation() {
    try {
      supportedMode(this.mode);
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      const catalog = this._getCatalog();
      const eligible = catalog
        ? catalog.parts.filter(
            (name) =>
              catalog.canConsume(name) && (!this.activePartTypes || this.activePartTypes.has(name))
          )
        : null;
      if (catalog && !eligible.length)
        return failure('no_available_part', 'No Part type is available in inventory');
      if (!this.aggregatedParts.length) return this.addFirstPartToAggregation();
      for (let attempts = 0; attempts < 1000; attempts++) {
        const selectedName = catalog?.returnWeightedPart(this.randomFn, eligible);
        const parent =
          this.aggregatedParts[randomInt(this.randomFn, 0, this.aggregatedParts.length - 1)];
        if (!parent.activeConnections.length) continue;
        const connectionId = randomChoice(this.randomFn, parent.activeConnections);
        const connection = parent.connections[connectionId];
        if (!connection.activeRules.length) continue;
        const rule = connection.rulesTable[randomChoice(this.randomFn, connection.activeRules)];
        if (
          !rule ||
          (catalog && rule.partB !== selectedName) ||
          (this.activePartTypes && !this.activePartTypes.has(rule.partB))
        )
          continue;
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
      const catalog = this._getCatalog();
      const partToRemove = this.aggregatedParts.find((part) => part.id === partId);
      if (!partToRemove) return failure('unknown_part', 'Part to remove was not found', 'partId');
      const removed = new Set([partId]);
      // Follow parent links rather than trusting caller-maintained children arrays.
      let size;
      do {
        size = removed.size;
        for (const part of this.aggregatedParts) if (removed.has(part.parent)) removed.add(part.id);
      } while (size !== removed.size);
      const removedParts = this.aggregatedParts.filter((part) => removed.has(part.id));
      // Validate all refunds before editing the model. Pre-existing imported Part
      // types outside the inventory are not counted/refunded; no history is inferred.
      const refunded = catalog?.copy();
      for (const part of removedParts) {
        if (refunded?.parts.includes(part.name)) refunded.update(part.name, 1);
      }
      this.removedParts = removedParts;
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
      if (catalog) {
        catalog.dict = refunded.dict;
        catalog.partsTotal = refunded.partsTotal;
        catalog.isEmpty = refunded.isEmpty;
      }
      this._fieldQueueDirty = true;
      return success([...this.removedParts]);
    } catch (error) {
      if (!isExpectedError(error)) throw error;
      return failure(error.code, error.message, error.path ?? '');
    }
  }

  /**
   * Check an already placed candidate's primary collider and mode-1 additional
   * collider. Successful variant state belongs to this candidate only.
   * @param {Part} partTrans
   * @returns {boolean}
   */
  _checkCollision(partTrans) {
    const mode = supportedMode(this.mode);
    if (partTrans instanceof AdvancedPart) partTrans._assertSupported();
    for (const existing of this.aggregatedParts) {
      if (existing instanceof AdvancedPart) existing._assertSupported();
    }
    // GH-Wasp difference: retain JS's surface-only placement contract, without
    // GH's additional center-overlap gate. coll_check=false bypasses primary
    // surface checks; mode-1 additional colliders are independent, as in GH.
    // Test every existing collider: JS dim is derived from display geometry and
    // is not a safe radius for off-center or larger explicit collider meshes.
    if (this.collisionCheck) {
      const parts = this.aggregatedParts.map((part) => ({ collider: placementCollider(part) }));
      if (
        placementCollider(partTrans).checkCollisionsById(
          parts,
          parts.map((_, i) => i)
        )
      )
        return true;
    }
    if (mode === 1 && partTrans instanceof AdvancedPart && partTrans.additionalCollider) {
      // GH aggregation.py::additional_collider_check. The candidate is already
      // placed. Share read-only meshes in a fresh probe, resetting valid state.
      const add = partTrans.additionalCollider;
      const probe = new Collider(add.geometry, add.multiple, add.checkAll, add.connections, []);
      if (probe.checkCollisionsWithParts(this.aggregatedParts)) return true;
      // GH-Wasp difference: update this candidate only, not its catalog base.
      add.validConnections = [...probe.validConnections];
    }
    return false;
  }

  /**
   * Place the first part in the aggregation by name (for manual mode).
   * @param {string} partName
   * @returns {import('../types/index.js').WorkflowResult<import('./part.js').Part>} Registered Part or domain diagnostics
   */
  placeFirstPart(partName) {
    try {
      supportedMode(this.mode);
      this._getCatalog();
      if (this.aggregatedParts.length > 0) {
        return failure('not_empty', 'Aggregation is not empty');
      }
      if (!Object.hasOwn(this.parts, partName)) {
        return failure('unknown_part', `Part "${partName}" not found in catalog`);
      }
      const catalogPart = this.parts[partName];
      if (!this._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
      if (!this._catalogAllows(partName))
        return failure('unavailable_part', 'Part unavailable in inventory catalog');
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
      this._getCatalog();
      const parentPart = this.aggregatedParts.find((p) => p.id === parentPartId);
      if (!parentPart) return failure('unknown_parent', 'Parent part not found');
      if (!parentPart.activeConnections.includes(connectionId)) {
        return failure('inactive_connection', 'Connection is not active on parent');
      }

      const conn = parentPart.connections[connectionId];
      if (!Object.hasOwn(this.parts, partName))
        return failure('unknown_part', `Part "${partName}" not found in catalog`);
      const catalogPart = this.parts[partName];
      if (!this._catalogAllows(partName))
        return failure('unavailable_part', 'Part unavailable in inventory catalog');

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
   * Set which part types are allowed for random or scalar-Field aggregation.
   * Pass null or undefined to allow all parts.
   * @param {string[]|null} partNames
   * @returns {void}
   */
  setActivePartTypes(partNames) {
    this.activePartTypes = partNames ? new Set(partNames) : null;
    this._fieldQueueDirty = true;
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
