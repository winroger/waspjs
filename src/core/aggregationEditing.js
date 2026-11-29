/** WaspJS — staged forest edits; JS-specific extension to GH aggregation behavior. */
import { Matrix4 } from 'three';
import { Graph } from './graph.js';
import { assertAggregationState } from './transport/aggregationData.js';
import {
  assertPositiveRigidTransform,
  planeToPlane,
  relativeTransform,
} from './geometry/transforms.js';
import { ModelError, isExpectedError, success, failure } from '../contracts/results.js';

/** Look up stable IDs without treating them as sequence indices. @internal */
function placedPart(assembly, id) {
  const part = assembly.aggregatedParts.find((p) => p.id === id);
  if (!part) throw new ModelError('Placed Part not found', 'unknown_part', 'partId');
  return part;
}

/** Editing supports the existing parent forest, not arbitrary extra contact-graph edges. @internal */
function assertEditState(assembly) {
  assertAggregationState(assembly);
  const byId = new Map(assembly.aggregatedParts.map((p) => [String(p.id), p]));
  for (const neighbours of Object.values(assembly.graph.graphDictionary))
    for (const edge of Object.values(neighbours)) {
      const child = byId.get(String(edge.end));
      if (child.parent === null || String(child.parent) !== String(edge.start))
        throw new ModelError(
          'Editing requires a sequence forest without extra contact edges',
          'unsupported_graph'
        );
    }
  for (const part of assembly.aggregatedParts)
    if (
      part.parent !== null &&
      (part.activeConnections.includes(part.connToParent) ||
        placedPart(assembly, part.parent).activeConnections.includes(part.connOnParent))
    )
      throw new ModelError('Occupied connection remains active', 'invalid_occupancy');
}

/** Guard new edit inputs without changing the shared transport/geometry guard. @internal */
function assertEditTransform(matrix, label) {
  if (!matrix?.isMatrix4) throw new ModelError('Expected a Matrix4', 'invalid_transform');
  assertPositiveRigidTransform(matrix, label);
}

/** Stable sequence-order descendant/component query. Unknown IDs return []. @internal */
export function branchIds(assembly, id, wholeComponent = false) {
  let root = assembly.aggregatedParts.find((p) => p.id === id);
  if (!root) return [];
  const seen = new Set();
  while (wholeComponent && root.parent !== null) {
    if (seen.has(root.id)) throw new ModelError('Cyclic assembly');
    seen.add(root.id);
    root = placedPart(assembly, root.parent);
  }
  const ids = new Set([root.id]);
  let count;
  do {
    count = ids.size;
    for (const part of assembly.aggregatedParts) if (ids.has(part.parent)) ids.add(part.id);
  } while (count !== ids.size);
  return assembly.aggregatedParts.filter((p) => ids.has(p.id)).map((p) => p.id);
}

/** Copy instance state that Part.copy/transform deliberately resets. @internal */
function retainEditState(source, copy) {
  copy.activeConnections = [...source.activeConnections];
  copy.connections.forEach((c, i) => {
    c.rulesTable = [...source.connections[i].rulesTable];
    c.activeRules = [...source.connections[i].activeRules];
  });
  return copy;
}

function graphFor(parts) {
  const graph = new Graph();
  for (const part of parts) graph.addNode(part.id);
  for (const part of parts)
    if (part.parent !== null)
      graph.addEdge(part.parent, part.id, part.connOnParent, part.connToParent);
  return graph;
}

/** Execute against an isolated staged view; Aggregation alone commits its state. @internal */
export function editAssembly(assembly, action) {
  try {
    assertEditState(assembly);
    const stage = Object.assign(Object.create(Object.getPrototypeOf(assembly)), assembly, {
      aggregatedParts: [...assembly.aggregatedParts],
      graph: graphFor(assembly.aggregatedParts),
    });
    const copied = new Set();
    const context = {
      stage,
      mutable(id) {
        const part = placedPart(stage, id);
        if (copied.has(id)) return part;
        const copy = retainEditState(part, part.copy(true));
        stage.aggregatedParts[stage.aggregatedParts.indexOf(part)] = copy;
        copied.add(id);
        return copy;
      },
      replace(part) {
        const index = stage.aggregatedParts.findIndex((p) => p.id === part.id);
        if (index < 0) throw new ModelError('Placed Part not found', 'unknown_part');
        stage.aggregatedParts[index] = part;
        copied.add(part.id);
      },
      checkGeometry(ids, exclude = []) {
        const excluded = new Set(exclude);
        for (const id of ids) {
          const candidate = context.mutable(id);
          const probe = Object.assign(Object.create(Object.getPrototypeOf(stage)), stage, {
            aggregatedParts: stage.aggregatedParts.filter(
              (p) => p.id !== id && !excluded.has(p.id)
            ),
          });
          if (probe._checkCollision(candidate))
            throw new ModelError('Edited geometry collides', 'collision', `parts.${id}`);
        }
      },
    };
    const value = action(context);
    stage.graph = graphFor(stage.aggregatedParts);
    assertEditState(stage);
    // No host callbacks or random draws before this commit.
    assembly.aggregatedParts.splice(0, assembly.aggregatedParts.length, ...stage.aggregatedParts);
    assembly.graph = stage.graph;
    assembly._nextId = stage._nextId;
    assembly.removedParts = stage.removedParts;
    return success(value);
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    return failure(error.code, error.message, error.path);
  }
}

/** Prepared definition at an explicit cumulative pose, accounting for its base pose. @internal */
function partAtPose(assembly, name, pose = null) {
  if (!Object.hasOwn(assembly.parts, name))
    throw new ModelError('Unknown Part definition', 'unknown_part');
  const base = assembly.parts[name];
  const target = pose ?? base.transformation;
  assertEditTransform(target, 'Part pose');
  assertEditTransform(base.transformation, 'Base pose');
  return base.transform(relativeTransform(target, base.transformation));
}

/** Checked detached registration uses the same commit primitive as growth. @internal */
export function placeDetached(assembly, name, pose) {
  return editAssembly(assembly, ({ stage, checkGeometry }) => {
    if (!stage._canAllocateId()) throw new ModelError('Part ID range exhausted', 'id_exhausted');
    const part = partAtPose(stage, name, pose);
    stage._registerPart(part);
    checkGeometry([part.id]);
    return placedPart(stage, part.id);
  });
}

/** Disconnect a single directed parent edge in an isolated edit. @internal */
export function detach(context, id) {
  const part = context.mutable(id);
  if (part.parent === null) throw new ModelError('Part has no parent joint', 'not_connected');
  const parent = context.mutable(part.parent);
  parent.children = parent.children.filter((child) => child !== id);
  parent.activeConnections = [...new Set([...parent.activeConnections, part.connOnParent])];
  part.activeConnections = [...new Set([...part.activeConnections, part.connToParent])];
  part.parent = part.connOnParent = part.connToParent = null;
  return part;
}

/** Explicit vertex removal, distinct from existing subtree removal. @internal */
export function removeOnly(assembly, id) {
  return editAssembly(assembly, (context) => {
    const { stage } = context;
    const removed = placedPart(stage, id);
    if (removed.parent !== null) detach(context, id);
    for (const child of [...removed.children]) detach(context, child);
    stage.aggregatedParts = stage.aggregatedParts.filter((part) => part.id !== id);
    stage.removedParts = [removed];
    return removed;
  });
}

/** Apply delta once to each selected instance, retaining runtime slot/rule state. @internal */
function transformIds(context, ids, delta) {
  assertEditTransform(delta, 'Assembly edit');
  for (const id of ids) {
    const part = placedPart(context.stage, id);
    context.replace(retainEditState(part, part.transform(delta, false, true)));
  }
  return ids.map((id) => placedPart(context.stage, id));
}

/** Find an active directed rule; connection types do not override authored rules. @internal */
function permits(parent, onParent, child, onChild) {
  const connection = parent.connections[onParent];
  return (
    !!connection &&
    !!child.connections[onChild] &&
    connection.activeRules.some((i) => {
      const rule = connection.rulesTable[i];
      return rule?.partB === child.name && rule.connectionB === onChild;
    })
  );
}

function reversePath(assembly, id) {
  const edges = [];
  let child = placedPart(assembly, id);
  const seen = new Set();
  while (child.parent !== null) {
    if (seen.has(child.id)) throw new ModelError('Cyclic assembly');
    seen.add(child.id);
    const parent = placedPart(assembly, child.parent);
    if (!permits(child, child.connToParent, parent, child.connOnParent))
      throw new ModelError('Rerooting requires a usable reverse rule', 'missing_reverse_rule');
    edges.push({
      child: child.id,
      parent: parent.id,
      a: child.connOnParent,
      b: child.connToParent,
    });
    child = parent;
  }
  return edges;
}

function reroot(context, id) {
  const edges = reversePath(context.stage, id);
  const root = context.mutable(id);
  root.parent = root.connOnParent = root.connToParent = null;
  for (const edge of edges) {
    const child = context.mutable(edge.child),
      parent = context.mutable(edge.parent);
    parent.children = parent.children.filter((childId) => childId !== child.id);
    child.children.push(parent.id);
    parent.parent = child.id;
    parent.connOnParent = edge.b;
    parent.connToParent = edge.a;
  }
}

/** Join different components; same-component cycle closure is deliberately unsupported. @internal */
export function attachComponent(
  assembly,
  sourceId,
  sourceConnectionId,
  parentId,
  parentConnectionId
) {
  return editAssembly(assembly, (context) => {
    const { stage } = context;
    const ids = branchIds(stage, sourceId, true);
    if (ids.includes(parentId))
      throw new ModelError('Cannot attach a component to itself', 'cycle');
    const source = placedPart(stage, sourceId),
      parent = placedPart(stage, parentId);
    if (
      !source.activeConnections.includes(sourceConnectionId) ||
      !parent.activeConnections.includes(parentConnectionId) ||
      !permits(parent, parentConnectionId, source, sourceConnectionId)
    )
      throw new ModelError('Connection or rule is no longer available', 'unavailable_connection');
    const delta = planeToPlane(
      source.connections[sourceConnectionId].flipPlane,
      parent.connections[parentConnectionId].plane
    );
    reroot(context, sourceId);
    transformIds(context, ids, delta);
    const root = context.mutable(sourceId),
      target = context.mutable(parentId);
    root.parent = target.id;
    root.connOnParent = parentConnectionId;
    root.connToParent = sourceConnectionId;
    root.activeConnections = root.activeConnections.filter((i) => i !== sourceConnectionId);
    target.children.push(root.id);
    target.activeConnections = target.activeConnections.filter((i) => i !== parentConnectionId);
    context.checkGeometry(ids, ids);
    return ids.map((id) => placedPart(stage, id));
  });
}

/** Move complete components, never an arbitrary selected subset. @internal */
export function moveComponents(assembly, selected, delta) {
  return editAssembly(assembly, (context) => {
    if (!Array.isArray(selected) || !selected.length)
      throw new ModelError('Select at least one Part', 'invalid_selection');
    const ids = new Set();
    for (const id of selected) {
      placedPart(context.stage, id);
      for (const member of branchIds(context.stage, id, true)) ids.add(member);
    }
    transformIds(context, [...ids], delta);
    context.checkGeometry([...ids], [...ids]);
    return [...ids].map((id) => placedPart(context.stage, id));
  });
}

const fragments = new WeakMap();

/** Owned runtime fragment, deliberately not a new persistence format. @internal */
export function extractFragment(assembly, selected) {
  try {
    if (!Array.isArray(selected) || !selected.length)
      throw new ModelError('Select at least one Part', 'invalid_selection');
    assertEditState(assembly);
    const ids = new Set(selected);
    for (const id of ids) {
      const name = placedPart(assembly, id).name;
      if (!Object.hasOwn(assembly.parts, name))
        throw new ModelError(`Placed Part ${id} has no base definition`, 'missing_base', 'partIds');
    }
    const parts = assembly.aggregatedParts
      .filter((p) => ids.has(p.id))
      .map((part) => {
        const copy = retainEditState(part, part.copy(true));
        const released = part.children
          .filter((id) => !ids.has(id))
          .map((id) => placedPart(assembly, id).connOnParent);
        if (part.parent !== null && !ids.has(part.parent)) {
          released.push(part.connToParent);
          copy.parent = copy.connOnParent = copy.connToParent = null;
        }
        copy.children = part.children.filter((id) => ids.has(id));
        copy.activeConnections = [...new Set([...copy.activeConnections, ...released])];
        return copy;
      });
    const fragment = { parts };
    fragments.set(
      fragment,
      new Map(
        [...new Set(parts.map((p) => p.name))].map((name) => [
          name,
          JSON.stringify(assembly.parts[name].toData()),
        ])
      )
    );
    return success(fragment);
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    return failure(error.code, error.message, error.path);
  }
}

/** Insert only against matching existing definitions; no library merge/rebind. @internal */
export function insertFragment(assembly, fragment, delta = new Matrix4()) {
  return editAssembly(assembly, (context) => {
    const { stage } = context;
    const requirements = fragments.get(fragment);
    if (!requirements || !Array.isArray(fragment.parts) || !fragment.parts.length)
      throw new ModelError(
        'Expected a nonempty runtime fragment from extractFragment',
        'invalid_fragment'
      );
    assertEditTransform(delta, 'Fragment offset');
    for (const [name, expected] of requirements)
      if (
        !Object.hasOwn(stage.parts, name) ||
        JSON.stringify(stage.parts[name].toData()) !== expected
      )
        throw new ModelError(
          'Fragment requires the same existing definitions',
          'incompatible_definition'
        );
    const check = { aggregatedParts: fragment.parts, graph: graphFor(fragment.parts) };
    assertEditState(check);
    if (fragment.parts.some((p) => !requirements.has(p.name)))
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
    for (const [i, source] of fragment.parts.entries()) {
      const copy = copies[i];
      copy.parent = source.parent === null ? null : idMap.get(source.parent);
      copy.children = source.children.map((id) => idMap.get(id));
      if (
        copy.parent !== null &&
        !permits(placedPart(stage, copy.parent), copy.connOnParent, copy, copy.connToParent)
      )
        throw new ModelError('Fragment joint has no usable rule', 'unavailable_connection');
    }
    const ids = [...idMap.values()];
    context.checkGeometry(ids, ids);
    return { parts: ids.map((id) => placedPart(stage, id)), idMap };
  });
}
