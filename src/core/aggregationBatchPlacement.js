/** WaspJS — batch placement of Parts under given IDs, checked once; JS-specific extension of GH Aggregation. */
import { ModelError } from '../contracts/results.js';
import { planeToPlane } from './geometry/transforms.js';
import { editAssembly, partAtPose } from './aggregationEditing.js';
import { currentRuleIndex } from './aggregationPlacement.js';
import { connectParts, findPlacedPart } from './aggregationState.js';
import { findActiveRule } from './ruleIndex.js';
import { isRecord, readNested } from './transport/records.js';

/** Keys of a placeParts entry. */
const PLACEMENT_ENTRY_KEYS = new Set([
  'id',
  'name',
  'transform',
  'parent',
  'connOnParent',
  'connToParent',
]);

/**
 * Place a batch of Parts as one edit: roots at given poses, connected Parts through
 * active rules at their joints, under given or newly allocated IDs. The placed state
 * is checked once, after the whole batch; the batch commits completely or not at all.
 * @internal
 * @param {Aggregation} aggregation
 * @param {import('../types/index.js').PartPlacementEntry[]} entries
 * @returns {import('../types/index.js').WorkflowResult<Part[]>} Placed Parts in entry order
 */
export function placeParts(aggregation, entries) {
  return editAssembly(
    aggregation,
    (context) => {
      const { stage } = context;
      if (!Array.isArray(entries) || !entries.length)
        throw new ModelError(
          'Expected a nonempty array of entries',
          'invalid_selection',
          'entries'
        );
      const taken = new Set(stage.aggregatedParts.map((part) => String(part.id)));
      /** Entry index by explicit ID, for parents placed in the same batch. */
      const entryIndex = new Map();
      entries.forEach((entry, index) =>
        readNested(`entries[${index}]`, () => {
          if (!isRecord(entry)) throw new ModelError('Expected an entry object', 'invalid_option');
          for (const key of Object.keys(entry))
            if (!PLACEMENT_ENTRY_KEYS.has(key))
              throw new ModelError(`Unknown entry key "${key}"`, 'invalid_option', key);
          if (!Object.hasOwn(stage.parts, entry.name))
            throw new ModelError(
              `Part "${entry.name}" has no base definition`,
              'unknown_part',
              'name'
            );
          if (entry.id == null) return;
          if (
            !(typeof entry.id === 'number' && Number.isSafeInteger(entry.id)) &&
            !(typeof entry.id === 'string' && entry.id.length > 0)
          )
            throw new ModelError(
              'Expected a safe integer or nonempty string ID',
              'invalid_id',
              'id'
            );
          if (taken.has(String(entry.id)))
            throw new ModelError(`Part ID ${entry.id} is already used`, 'duplicate_id', 'id');
          taken.add(String(entry.id));
          entryIndex.set(entry.id, index);
          // An explicit ID moves the allocator beyond it, never back.
          if (typeof entry.id === 'number') stage._nextId = Math.max(stage._nextId, entry.id + 1);
        })
      );
      const ids = entries.map((entry) => {
        if (entry.id != null) return entry.id;
        if (!stage._canAllocateId())
          throw new ModelError('Part ID range exhausted', 'id_exhausted');
        return stage._nextId++;
      });
      // Parents before children, iteratively so that long chains cannot overflow the stack.
      const order = [];
      const ordered = new Set();
      for (let start = 0; start < entries.length; start++) {
        const chain = new Set();
        for (let index = start; index !== undefined && !ordered.has(index); ) {
          if (chain.has(index))
            throw new ModelError(
              'Cyclic part hierarchy',
              'cyclic_hierarchy',
              `entries[${index}].parent`
            );
          chain.add(index);
          const parent = entries[index].parent;
          index = parent == null ? undefined : entryIndex.get(parent);
        }
        for (const index of [...chain].reverse()) {
          ordered.add(index);
          order.push(index);
        }
      }
      const existing = stage.aggregatedParts.length;
      const placed = new Array(entries.length);
      const jointCopies = new Map();
      /** The parent of an entry: a batch Part, or the staged joint copy of a placed Part. */
      const parentOf = (entry) => {
        const parentIndex = entryIndex.get(entry.parent);
        if (parentIndex !== undefined) return placed[parentIndex];
        if (!jointCopies.has(entry.parent)) {
          const part = findPlacedPart(stage, entry.parent);
          if (!part) throw new ModelError('Parent part not found', 'unknown_parent', 'parent');
          // A joint changes only children and open slots; geometry, collider and
          // connections stay shared with the committed Part.
          const copy = Object.assign(Object.create(Object.getPrototypeOf(part)), part, {
            children: [...part.children],
            activeConnections: [...part.activeConnections],
          });
          context.replace(copy);
          jointCopies.set(entry.parent, copy);
        }
        return jointCopies.get(entry.parent);
      };
      const ruleIndex = currentRuleIndex(stage);
      for (const index of order)
        placed[index] = readNested(`entries[${index}]`, () => {
          const entry = entries[index];
          const parent = entry.parent == null ? null : parentOf(entry);
          const part = entryPart(stage, entry, parent);
          part.resetPart(ruleIndex);
          part.id = ids[index];
          if (stage._checkCollision(part)) throw new ModelError('Collision detected', 'collision');
          if (parent) connectParts(parent, entry.connOnParent, part, entry.connToParent);
          stage.aggregatedParts.push(part);
          return part;
        });
      // Batch Parts follow the existing ones in entry order, not placement order.
      stage.aggregatedParts = [...stage.aggregatedParts.slice(0, existing), ...placed];
      return placed;
    },
    false
  );
}

/**
 * The Part of one placeParts entry in its placed pose: a root at the entry's pose,
 * or a connected Part posed by its joint as placePartAtConnection poses it.
 * @param {Aggregation} stage
 * @param {import('../types/index.js').PartPlacementEntry} entry
 * @param {Part|null} parent Staged parent, null for a root
 * @returns {Part}
 * @throws {ModelError} With a path relative to the entry
 */
function entryPart(stage, entry, parent) {
  if (!parent) {
    if (entry.connOnParent != null || entry.connToParent != null)
      throw new ModelError('A joint needs a parent', 'invalid_parent', 'parent');
    return readNested('transform', () => partAtPose(stage, entry.name, entry.transform ?? null));
  }
  if (entry.transform != null)
    throw new ModelError(
      'A connected Part takes its pose from its joint',
      'invalid_transform',
      'transform'
    );
  const { connOnParent, connToParent } = entry;
  if (!parent.activeConnections.includes(connOnParent))
    throw new ModelError(
      'Connection is not active on parent',
      'inactive_connection',
      'connOnParent'
    );
  const basePart = stage.parts[entry.name];
  if (!Number.isInteger(connToParent) || !basePart.connections[connToParent])
    throw new ModelError(
      `Part "${entry.name}" has no connection ${connToParent}`,
      'unknown_connection',
      'connToParent'
    );
  if (!findActiveRule(parent.connections[connOnParent], entry.name, connToParent))
    throw new ModelError('No matching rule for this placement', 'no_matching_rule');
  return basePart.transform(
    planeToPlane(
      basePart.connections[connToParent].flipPlane,
      parent.connections[connOnParent].plane
    )
  );
}

/** @import { Aggregation } from './aggregation.js' */

/** @import { Part } from './part.js' */
