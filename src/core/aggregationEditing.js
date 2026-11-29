/** WaspJS — staged edits of the placed parent forest; JS-specific extension of GH Aggregation. */
import { Matrix4 } from 'three';
import { ModelError, failure, success } from '../contracts/results.js';
import {
  assertPositiveRigidTransform,
  planeToPlane,
  relativeTransform,
} from './geometry/transforms.js';
import { attempt } from './aggregationResults.js';
import { withRuleIndex } from './aggregationPlacement.js';
import { branchIds } from './aggregationQueries.js';
import {
  assertAggregationState,
  clearParent,
  connectParts,
  descendantIds,
  disconnectParts,
  findPlacedPart,
  placedPart,
  placedPartIndex,
  releaseConnection,
  sequenceGraph,
  setParent,
} from './aggregationState.js';
import { rulePermits } from './ruleIndex.js';

/**
 * Editing supports the parent forest, not extra contact-graph edges.
 * @throws {ModelError} The placed state is invalid, has extra edges or open joint slots
 */
function assertEditState(aggregation) {
  assertAggregationState(aggregation);
  assertForestGraph(aggregation);
  for (const part of aggregation.aggregatedParts)
    if (
      part.parent !== null &&
      (part.activeConnections.includes(part.connToParent) ||
        placedPart(aggregation, part.parent).activeConnections.includes(part.connOnParent))
    )
      throw new ModelError('Occupied connection remains active', 'invalid_occupancy');
}

/**
 * The graph may lack nodes and parent-joint edges, which an edit derives from the
 * parent links, but holds nothing else that the derived sequence graph would drop.
 * @throws {ModelError} invalid_graph for a node of no placed Part; unsupported_graph
 *   for an edge that is not the parent joint of its end Part
 */
function assertForestGraph(aggregation) {
  const partsById = new Map(aggregation.aggregatedParts.map((part) => [String(part.id), part]));
  for (const [node, neighbours] of Object.entries(aggregation.graph.graphDictionary)) {
    if (!partsById.has(node))
      throw new ModelError(`Graph references unknown part ${node}`, 'invalid_graph', 'graph');
    for (const edge of Object.values(neighbours)) {
      const child = partsById.get(String(edge.end));
      if (
        !child ||
        child.parent === null ||
        String(child.parent) !== String(edge.start) ||
        edge.connStart !== child.connOnParent ||
        edge.connEnd !== child.connToParent
      )
        throw new ModelError(
          'Editing requires a sequence forest without extra contact edges',
          'unsupported_graph'
        );
    }
  }
}

/**
 * Replace the contents of the live placed-Parts array in place. A loop, not
 * splice(0, n, ...items), which fails beyond the engine's argument limit.
 */
function replaceItems(target, items) {
  target.length = items.length;
  for (let i = 0; i < items.length; i++) target[i] = items[i];
}

/** @throws {ModelError} The value is not a positive rigid Matrix4 */
function assertEditTransform(matrix, label) {
  if (!matrix?.isMatrix4) throw new ModelError('Expected a Matrix4', 'invalid_transform');
  assertPositiveRigidTransform(matrix, label);
}

/** Copy the slot and rule-table state that Part.copy and Part.transform reset. */
function retainEditState(source, copy) {
  copy.activeConnections = [...source.activeConnections];
  copy.connections.forEach((connection, index) => {
    connection.rulesTable = [...source.connections[index].rulesTable];
    connection.activeRules = [...source.connections[index].activeRules];
  });
  return copy;
}

/**
 * Run an edit against an isolated staged view and commit it only when the action
 * and the final state check succeed; Aggregation alone owns the committed state.
 * The staged graph is derived from the parent links. The rules array is checked
 * against its RuleIndex once for the whole edit.
 * @internal
 * @param {Aggregation} aggregation
 * @param {(context: EditContext) => unknown} action
 * @param {boolean} [checkStart=true] False checks only the final state, so an edit
 *   may complete a placed state that is incomplete before it (assertForestGraph)
 * @returns {import('../types/index.js').WorkflowResult<unknown>}
 */
export function editAssembly(aggregation, action, checkStart = true) {
  return attempt(() => {
    if (checkStart) assertEditState(aggregation);
    else assertForestGraph(aggregation);
    const view = (source, parts) =>
      Object.assign(Object.create(Object.getPrototypeOf(source)), source, {
        aggregatedParts: parts,
      });
    const stage = view(aggregation, [...aggregation.aggregatedParts]);
    stage.graph = sequenceGraph(aggregation.aggregatedParts);
    const copiedIds = new Set();
    const context = {
      stage,
      mutable(id) {
        const part = placedPart(stage, id);
        if (copiedIds.has(id)) return part;
        const copy = retainEditState(part, part.copy(true));
        stage.aggregatedParts[placedPartIndex(stage, id)] = copy;
        copiedIds.add(id);
        return copy;
      },
      replace(part) {
        placedPart(stage, part.id);
        stage.aggregatedParts[placedPartIndex(stage, part.id)] = part;
        copiedIds.add(part.id);
      },
      checkGeometry(ids, exclude = []) {
        const candidates = ids.map((id) => context.mutable(id));
        const excluded = new Set(exclude);
        const obstacles = stage.aggregatedParts.filter((part) => !excluded.has(part.id));
        const sharedProbe = view(stage, obstacles);
        for (const candidate of candidates) {
          const probe = excluded.has(candidate.id)
            ? sharedProbe
            : view(
                stage,
                obstacles.filter((part) => part.id !== candidate.id)
              );
          if (probe._checkCollision(candidate))
            throw new ModelError('Edited geometry collides', 'collision', `parts.${candidate.id}`);
        }
      },
    };
    const value = withRuleIndex(stage, () => action(context));
    stage.graph = sequenceGraph(stage.aggregatedParts);
    assertEditState(stage);
    // No host callbacks or random draws happen before this commit.
    replaceItems(aggregation.aggregatedParts, stage.aggregatedParts);
    aggregation.graph = stage.graph;
    aggregation._nextId = stage._nextId;
    aggregation.removedParts = stage.removedParts;
    return success(value);
  });
}

/**
 * Base definition at an explicit cumulative pose, accounting for its own base pose.
 * @internal
 * @param {Aggregation} aggregation
 * @param {string} name Base definition name
 * @param {Matrix4|null} [pose=null] Null keeps the base pose
 * @returns {Part}
 * @throws {ModelError} unknown_part; invalid_transform for a pose that is not positive rigid
 */
export function partAtPose(aggregation, name, pose = null) {
  if (!Object.hasOwn(aggregation.parts, name))
    throw new ModelError(`Part "${name}" has no base definition`, 'unknown_part');
  const basePart = aggregation.parts[name];
  const target = pose ?? basePart.transformation;
  assertEditTransform(target, 'Part pose');
  assertEditTransform(basePart.transformation, 'Base pose');
  return basePart.transform(relativeTransform(target, basePart.transformation));
}

/**
 * Register a new root Part at a pose through the same commit as growth.
 * @internal
 * @param {Aggregation} aggregation
 * @param {string} name Base definition name
 * @param {Matrix4|null} pose
 * @returns {import('../types/index.js').WorkflowResult<Part>}
 */
export function placeDetached(aggregation, name, pose) {
  return editAssembly(aggregation, ({ stage, checkGeometry }) => {
    if (!stage._canAllocateId()) throw new ModelError('Part ID range exhausted', 'id_exhausted');
    const part = partAtPose(stage, name, pose);
    stage._registerPart(part);
    checkGeometry([part.id]);
    return placedPart(stage, part.id);
  });
}

/**
 * Split the parent joint of one Part inside an edit; neither component moves.
 * @internal
 * @param {EditContext} context
 * @param {number|string} id
 * @returns {Part} The staged, now parentless Part
 * @throws {ModelError} The Part is unknown or has no parent
 */
export function detach(context, id) {
  const part = context.mutable(id);
  if (part.parent === null) throw new ModelError('Part has no parent joint', 'not_connected');
  disconnectParts(context.mutable(part.parent), part);
  return part;
}

/**
 * Remove one Part; its parent joint and child joints are split first.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} id
 * @returns {import('../types/index.js').WorkflowResult<Part>}
 */
export function removeOnly(aggregation, id) {
  return editAssembly(aggregation, (context) => {
    const { stage } = context;
    const removed = placedPart(stage, id);
    if (removed.parent !== null) detach(context, id);
    for (const childId of [...removed.children]) detach(context, childId);
    stage.aggregatedParts = stage.aggregatedParts.filter((part) => part.id !== id);
    stage.removedParts = [removed];
    return removed;
  });
}

/**
 * Remove a Part and its descendants in place, keeping unrelated branches. The
 * parent's slot reopens; slots between removed Parts stay as they are. Changes the
 * aggregation directly rather than through a staged edit.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number|string} partId
 * @returns {import('../types/index.js').WorkflowResult<Part[]>}
 */
export function removeBranch(aggregation, partId) {
  return attempt(() => {
    if (!findPlacedPart(aggregation, partId))
      return failure('unknown_part', 'Part to remove was not found', 'partId');
    const removedIds = descendantIds(aggregation, partId);
    aggregation.removedParts = aggregation.aggregatedParts.filter((part) =>
      removedIds.has(part.id)
    );
    for (const part of aggregation.removedParts) {
      const parent =
        part.parent === null || removedIds.has(part.parent)
          ? null
          : findPlacedPart(aggregation, part.parent);
      if (parent) {
        parent.children = parent.children.filter((id) => !removedIds.has(id));
        releaseConnection(parent, part.connOnParent);
      }
      aggregation.graph.removeNode(part.id);
    }
    const kept = aggregation.aggregatedParts.filter((part) => !removedIds.has(part.id));
    replaceItems(aggregation.aggregatedParts, kept);
    return success([...aggregation.removedParts]);
  });
}

/** Apply delta once to each selected Part, keeping its slot and rule-table state. */
function transformIds(context, ids, delta) {
  assertEditTransform(delta, 'Assembly edit');
  for (const id of ids) {
    const part = placedPart(context.stage, id);
    context.replace(retainEditState(part, part.transform(delta, false, true)));
  }
}

/** Joints from a Part up to its root, each checked for a usable reverse rule. */
function reversePath(aggregation, id) {
  const joints = [];
  let child = placedPart(aggregation, id);
  const visited = new Set();
  while (child.parent !== null) {
    if (visited.has(child.id)) throw new ModelError('Cyclic assembly');
    visited.add(child.id);
    const parent = placedPart(aggregation, child.parent);
    if (!rulePermits(child, child.connToParent, parent, child.connOnParent))
      throw new ModelError('Rerooting requires a usable reverse rule', 'missing_reverse_rule');
    joints.push({
      childId: child.id,
      parentId: parent.id,
      connectionOnParent: child.connOnParent,
      connectionToParent: child.connToParent,
    });
    child = parent;
  }
  return joints;
}

/** Make a Part the root of its component by reversing every joint above it. */
function reroot(context, id) {
  const joints = reversePath(context.stage, id);
  clearParent(context.mutable(id));
  for (const joint of joints) {
    const child = context.mutable(joint.childId);
    const parent = context.mutable(joint.parentId);
    parent.children = parent.children.filter((childId) => childId !== child.id);
    setParent(parent, child, joint.connectionToParent, joint.connectionOnParent);
  }
}

/**
 * Join two different components; closing a cycle within one component is unsupported.
 * @internal
 * @returns {import('../types/index.js').WorkflowResult<Part[]>}
 */
export function attachComponent(
  aggregation,
  sourceId,
  sourceConnectionId,
  parentId,
  parentConnectionId
) {
  return editAssembly(aggregation, (context) => {
    const { stage } = context;
    const ids = branchIds(stage, sourceId, true);
    if (ids.includes(parentId))
      throw new ModelError('Cannot attach a component to itself', 'cycle');
    const source = placedPart(stage, sourceId);
    const parent = placedPart(stage, parentId);
    if (
      !source.activeConnections.includes(sourceConnectionId) ||
      !parent.activeConnections.includes(parentConnectionId) ||
      !rulePermits(parent, parentConnectionId, source, sourceConnectionId)
    )
      throw new ModelError('Connection or rule is no longer available', 'unavailable_connection');
    const delta = planeToPlane(
      source.connections[sourceConnectionId].flipPlane,
      parent.connections[parentConnectionId].plane
    );
    reroot(context, sourceId);
    transformIds(context, ids, delta);
    const root = context.mutable(sourceId);
    const target = context.mutable(parentId);
    connectParts(target, parentConnectionId, root, sourceConnectionId);
    context.checkGeometry(ids, ids);
    return ids.map((id) => placedPart(stage, id));
  });
}

/**
 * Move the union of the selected Parts' whole components, never a partial subset.
 * @internal
 * @returns {import('../types/index.js').WorkflowResult<Part[]>}
 */
export function moveComponents(aggregation, selected, delta) {
  return editAssembly(aggregation, (context) => {
    if (!Array.isArray(selected) || !selected.length)
      throw new ModelError('Select at least one Part', 'invalid_selection');
    const ids = new Set();
    for (const id of selected) {
      placedPart(context.stage, id);
      // A selected member of an already collected component adds nothing new.
      if (!ids.has(id)) for (const member of branchIds(context.stage, id, true)) ids.add(member);
    }
    const moved = [...ids];
    transformIds(context, moved, delta);
    context.checkGeometry(moved, moved);
    return moved.map((id) => placedPart(context.stage, id));
  });
}

/** Base definition snapshots each extracted fragment requires; not a persistence format. */
const fragmentDefinitions = new WeakMap();

/**
 * Copy exactly the selected Parts into an owned runtime fragment, reopening the
 * slots of joints that cross the selection boundary.
 * @internal
 * @param {Aggregation} aggregation
 * @param {Array<number|string>} selected
 * @returns {import('../types/index.js').WorkflowResult<{parts: Part[]}>}
 */
export function extractFragment(aggregation, selected) {
  return attempt(() => {
    if (!Array.isArray(selected) || !selected.length)
      throw new ModelError('Select at least one Part', 'invalid_selection');
    assertEditState(aggregation);
    const ids = new Set(selected);
    for (const id of ids) {
      const name = placedPart(aggregation, id).name;
      if (!Object.hasOwn(aggregation.parts, name))
        throw new ModelError(`Placed Part ${id} has no base definition`, 'missing_base', 'partIds');
    }
    const parts = aggregation.aggregatedParts
      .filter((part) => ids.has(part.id))
      .map((part) => {
        const copy = retainEditState(part, part.copy(true));
        copy.children = part.children.filter((id) => ids.has(id));
        for (const childId of part.children)
          if (!ids.has(childId))
            releaseConnection(copy, placedPart(aggregation, childId).connOnParent);
        if (part.parent !== null && !ids.has(part.parent)) {
          releaseConnection(copy, part.connToParent);
          clearParent(copy);
        }
        return copy;
      });
    const fragment = { parts };
    const names = new Set(parts.map((part) => part.name));
    fragmentDefinitions.set(
      fragment,
      new Map([...names].map((name) => [name, JSON.stringify(aggregation.parts[name].toData())]))
    );
    return success(fragment);
  });
}

/**
 * Insert an extracted fragment with fresh IDs; every definition must match the
 * one it was extracted with. Definitions are not merged or rebound.
 * @internal
 * @param {Aggregation} aggregation
 * @param {{parts: Part[]}} fragment Value returned by extractFragment
 * @param {Matrix4} [delta] Positive-rigid offset; identity by default
 * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').FragmentInsertion>}
 */
export function insertFragment(aggregation, fragment, delta = new Matrix4()) {
  return editAssembly(aggregation, (context) => {
    const { stage } = context;
    const definitions = fragmentDefinitions.get(fragment);
    if (!definitions || !Array.isArray(fragment.parts) || !fragment.parts.length)
      throw new ModelError(
        'Expected a nonempty runtime fragment from extractFragment',
        'invalid_fragment'
      );
    assertEditTransform(delta, 'Fragment offset');
    for (const [name, expected] of definitions)
      if (
        !Object.hasOwn(stage.parts, name) ||
        JSON.stringify(stage.parts[name].toData()) !== expected
      )
        throw new ModelError(
          'Fragment requires the same base definitions',
          'incompatible_definition'
        );
    assertEditState({ aggregatedParts: fragment.parts, graph: sequenceGraph(fragment.parts) });
    if (fragment.parts.some((part) => !definitions.has(part.name)))
      throw new ModelError('Fragment contains an unrecognized definition', 'invalid_fragment');
    const idMap = new Map();
    const copies = [];
    for (const source of fragment.parts) {
      if (!stage._canAllocateId()) throw new ModelError('Part ID range exhausted', 'id_exhausted');
      const copy = source.transform(delta, false, true);
      stage._registerPart(copy);
      idMap.set(source.id, copy.id);
      copy.activeConnections = [...source.activeConnections];
      copies.push(copy);
    }
    for (const [index, source] of fragment.parts.entries()) {
      const copy = copies[index];
      copy.parent = source.parent === null ? null : idMap.get(source.parent);
      copy.children = source.children.map((id) => idMap.get(id));
      if (
        copy.parent !== null &&
        !rulePermits(placedPart(stage, copy.parent), copy.connOnParent, copy, copy.connToParent)
      )
        throw new ModelError('Fragment joint has no usable rule', 'unavailable_connection');
    }
    const ids = [...idMap.values()];
    context.checkGeometry(ids, ids);
    return { parts: ids.map((id) => placedPart(stage, id)), idMap };
  });
}

/** @import { Aggregation } from './aggregation.js' */

/** @import { Part } from './part.js' */

/**
 * @typedef {object} EditContext
 * @property {Aggregation} stage Isolated staged view
 * @property {(id: number|string) => Part} mutable Staged copy of a placed Part, made once
 * @property {(part: Part) => void} replace Replace the staged Part with the same ID
 * @property {(ids: Array<number|string>, exclude?: Array<number|string>) => void} checkGeometry
 *   Throw a collision ModelError when a staged Part collides with the non-excluded others
 */
