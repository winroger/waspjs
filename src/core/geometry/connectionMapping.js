/** WaspJS — advisory authored-frame analysis; no persistent physical-opening model. */
import { ModelError } from '../../contracts/results.js';

/** Prepared frames in authored order; coincidence suggests alternatives, not exclusivity. @internal */
export function connectionAlternatives(part, positionTolerance, angularTolerance) {
  const groups = [];
  for (const connection of part.connections) {
    const plane = connection.plane;
    let group = groups.find(
      (g) =>
        g.type === connection.type &&
        g.origin.distanceTo(plane.origin) <= positionTolerance &&
        g.normal.angleTo(plane.zAxis) <= angularTolerance
    );
    if (!group) {
      group = {
        type: connection.type,
        origin: plane.origin.clone(),
        normal: plane.zAxis.clone(),
        connectionIds: [],
      };
      groups.push(group);
    }
    group.connectionIds.push(connection.id);
  }
  return groups;
}

/** Complete injective ID map; explicit correspondence may deliberately change fitting geometry. @internal */
export function connectionMapping(
  source,
  target,
  explicit = null,
  angularTolerance = 1e-6,
  allowTypeChange = false
) {
  if (explicit !== null) {
    if (!(explicit instanceof Map) || explicit.size !== source.connections.length)
      throw new ModelError(
        'Provide a complete Map of source to target connection IDs',
        'invalid_mapping'
      );
    const result = new Map();
    for (const connection of source.connections) {
      const id = explicit.get(connection.id),
        other = target.connections[id];
      if (
        !Number.isInteger(id) ||
        !other ||
        result.has(connection.id) ||
        (!allowTypeChange && connection.type !== other.type)
      )
        throw new ModelError('Invalid connection correspondence', 'invalid_mapping');
      result.set(connection.id, id);
    }
    if (new Set(result.values()).size !== result.size)
      throw new ModelError('Connection correspondence must be one-to-one', 'invalid_mapping');
    return result;
  }
  const solutions = [];
  const search = (index, mapping, used) => {
    if (solutions.length > 1) return;
    if (index === source.connections.length) {
      solutions.push(new Map(mapping));
      return;
    }
    const connection = source.connections[index];
    for (const other of target.connections) {
      if (
        used.has(other.id) ||
        (!allowTypeChange && connection.type !== other.type) ||
        connection.plane.zAxis.angleTo(other.plane.zAxis) > angularTolerance ||
        connection.plane.xAxis.angleTo(other.plane.xAxis) > angularTolerance
      )
        continue;
      mapping.set(connection.id, other.id);
      used.add(other.id);
      search(index + 1, mapping, used);
      mapping.delete(connection.id);
      used.delete(other.id);
    }
  };
  search(0, new Map(), new Set());
  if (solutions.length !== 1)
    throw new ModelError(
      solutions.length
        ? 'Ambiguous frame correspondence; provide an explicit map'
        : 'No matching authored frame correspondence',
      solutions.length ? 'ambiguous_mapping' : 'missing_mapping'
    );
  return solutions[0];
}
