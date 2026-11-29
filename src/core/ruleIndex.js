/** WaspJS — indexed rule tables and active-rule lookup. GH counterpart: src/wasp/core/connection.py. */

/** No rules for an endpoint; shared and frozen so callers cannot grow it. */
const noRules = Object.freeze([]);

/** Index per rules array, so Aggregations and working copies that share rules share it. */
const indexes = new WeakMap();

/**
 * Directed rules grouped by their start endpoint (part name and connection index),
 * built in one pass. A lookup returns the same Rule objects, in rule-array order and
 * with duplicates, as Connection.generateRulesTable selects from the array, so
 * Part.resetPart(index) builds GH rule tables without scanning every rule again.
 * The index is a snapshot of the rule endpoints: edits to Rule objects after it was
 * built are not seen. Aggregation.ruleIndex rebuilds it when its rules array is
 * replaced, changes length or holds a different Rule object at any position; a
 * frozen rules array cannot change, so its index is reused without that check.
 * JS-specific: GH Connection.generate_rules_table scans the full rule list.
 */
export class RuleIndex {
  /**
   * @param {Rule[]} rules Kept by reference; holes in sparse arrays are skipped
   */
  constructor(rules) {
    /** The indexed rules array. */
    this.rules = rules;
    /** rules.length when the index was built. */
    this.size = rules.length;
    /**
     * @internal @private Shallow copy of `rules`, to detect replaced elements; null
     * once the array is known to be frozen, since it can no longer change.
     * @type {Rule[]|null}
     */
    this._items = Object.isFrozen(rules) ? null : rules.slice();
    /** @internal @private partA → connectionA → Rule[] */
    this._byStart = new Map();
    // forEach skips holes, as Array.prototype.filter does in generateRulesTable.
    rules.forEach((rule) => {
      // NaN never equals itself, so generateRulesTable never selects it.
      if (Number.isNaN(rule.connectionA)) return;
      let byConnection = this._byStart.get(rule.partA);
      if (!byConnection) this._byStart.set(rule.partA, (byConnection = new Map()));
      const list = byConnection.get(rule.connectionA);
      if (list) list.push(rule);
      else byConnection.set(rule.connectionA, [rule]);
    });
  }

  /**
   * Rules that start at one connection of a Part, in rule-array order.
   * @param {string} partName Rule partA
   * @param {number} connectionId Rule connectionA
   * @returns {readonly Rule[]} Shared array; copy it before changing it
   */
  rulesFor(partName, connectionId) {
    return this._byStart.get(partName)?.get(connectionId) ?? noRules;
  }

  /**
   * Whether a rule places partB at connectionB on partA's connectionA, whatever its
   * stored active flag.
   * @param {string} partA
   * @param {number} connectionA
   * @param {string} partB
   * @param {number} connectionB
   * @returns {boolean}
   */
  hasRule(partA, connectionA, partB, connectionB) {
    return this.rulesFor(partA, connectionA).some(
      (rule) => rule.partB === partB && rule.connectionB === connectionB
    );
  }
}

/**
 * The shared RuleIndex of a rules array, rebuilt when the array changed length or
 * holds a different Rule object at any position since the index was built. For a
 * mutable array the identity check is one pass over the array (1–2 ms for a million
 * rules); a frozen array cannot change, so its index is returned without the pass
 * once it is known to match (at most one pass after the array was frozen).
 * @internal
 * @param {Rule[]} rules
 * @returns {RuleIndex}
 */
export function ruleIndexFor(rules) {
  let index = indexes.get(rules);
  if (index && index._items === null) return index;
  if (!index || !sameItems(index._items, rules)) {
    index = new RuleIndex(rules);
    indexes.set(rules, index);
  } else if (Object.isFrozen(rules)) index._items = null;
  return index;
}

/** Whether two arrays hold the same items, by identity, at every position. */
function sameItems(first, second) {
  if (first.length !== second.length) return false;
  for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) return false;
  return true;
}

/**
 * Return the first active rule of a connection that places partName at connectionId.
 * Connection types do not override authored rules.
 * @internal
 * @param {Connection} connection
 * @param {string} partName
 * @param {number} connectionId Connection index on the placed Part
 * @returns {Rule|undefined}
 */
export function findActiveRule(connection, partName, connectionId) {
  for (const ruleIndex of connection.activeRules) {
    const rule = connection.rulesTable[ruleIndex];
    if (rule?.partB === partName && rule.connectionB === connectionId) return rule;
  }
  return undefined;
}

/**
 * Whether an active rule on the parent slot permits the child slot.
 * @internal
 * @param {Part} parent
 * @param {number} connectionOnParent
 * @param {Part} child
 * @param {number} connectionOnChild
 * @returns {boolean}
 */
export function rulePermits(parent, connectionOnParent, child, connectionOnChild) {
  const connection = parent.connections[connectionOnParent];
  return (
    !!connection &&
    !!child.connections[connectionOnChild] &&
    findActiveRule(connection, child.name, connectionOnChild) !== undefined
  );
}

/** @import { Connection } from './connection.js' */

/** @import { Part } from './part.js' */

/** @import { Rule } from './rule.js' */
