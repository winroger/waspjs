/** WaspJS — invocation-scoped ordered directed-rule index; no stale cross-call cache. */
import { Connection } from './connection.js';

const generateRulesTable = Connection.prototype.generateRulesTable;

/** Derive tables once per reset instead of scanning every rule per connection.
 * Live Rules retain identity/order/duplicates; active flags remain metadata.
 * Invocation scope observes in-place array/endpoint edits without a revision protocol.
 * @internal
 */
export function resetIndexedRules(part, rules) {
  const byConnection = new Map();
  rules.forEach((rule) => {
    if (rule.partA !== part.name || Number.isNaN(rule.connectionA)) return;
    let list = byConnection.get(rule.connectionA);
    if (!list) {
      list = [];
      byConnection.set(rule.connectionA, list);
    }
    list.push(rule);
  });
  part.activeConnections = [];
  for (const [index, connection] of part.connections.entries()) {
    // Owner can be edited independently on prepared runtime Connections.
    if (connection.part !== part.name || connection.generateRulesTable !== generateRulesTable)
      connection.generateRulesTable(rules);
    else {
      connection.rulesTable = [...(byConnection.get(connection.id) ?? [])];
      connection.activeRules = connection.rulesTable.map((_, i) => i);
    }
    part.activeConnections.push(index);
  }
}
