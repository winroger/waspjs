/** WaspJS — rule tables and active-rule lookup. GH counterpart: src/wasp/core/connection.py. */
import { Connection } from './connection.js';

const generateRulesTable = Connection.prototype.generateRulesTable;

/**
 * Rebuild every connection's rule table from one index of the rules, then reopen
 * every slot. Equivalent to Connection.generateRulesTable per connection: live Rules
 * keep their identity, order and duplicates, and Rule.active stays metadata. The
 * index lives for one call, so in-place edits to rules are always observed.
 * @internal
 * @param {Part} part
 * @param {Rule[]} rules
 */
export function resetIndexedRules(part, rules) {
  const rulesByConnection = new Map();
  // forEach skips holes in sparse rule arrays, as generateRulesTable does.
  rules.forEach((rule) => {
    if (rule.partA !== part.name || Number.isNaN(rule.connectionA)) return;
    if (!rulesByConnection.has(rule.connectionA)) rulesByConnection.set(rule.connectionA, []);
    rulesByConnection.get(rule.connectionA).push(rule);
  });
  part.activeConnections = [];
  for (const [index, connection] of part.connections.entries()) {
    // A Connection with another owner or its own rule-table method keeps its own lookup.
    if (connection.part !== part.name || connection.generateRulesTable !== generateRulesTable)
      connection.generateRulesTable(rules);
    else {
      connection.rulesTable = [...(rulesByConnection.get(connection.id) ?? [])];
      connection.activeRules = connection.rulesTable.map((_, ruleIndex) => ruleIndex);
    }
    part.activeConnections.push(index);
  }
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

/** @typedef {import('./part.js').Part} Part */

/** @typedef {import('./rule.js').Rule} Rule */
