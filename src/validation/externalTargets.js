/** WaspJS — explicit transient external-target/obstacle workflow validation. */
import { Plane } from '../core/plane.js';
import { validateFramePart } from './connectionMapping.js';
import { issue } from './common.js';

function owner(value) {
  return (
    value &&
    typeof value.namespace === 'string' &&
    value.namespace.trim() &&
    ((typeof value.id === 'string' && value.id.length > 0) || Number.isSafeInteger(value.id))
  );
}

/** @internal External ownership is namespaced; no special numeric-ID encoding or saved relationship. */
export function validateExternalTargets(options, diagnostics) {
  validateFramePart(options.part, 'part', diagnostics);
  if (typeof options.units !== 'string' || !options.units.trim())
    issue(diagnostics, 'invalid_units', 'units', 'Declare coordinate units');
  if (typeof options.compatibility !== 'function')
    issue(
      diagnostics,
      'missing_policy',
      'compatibility',
      'Provide an explicit synchronous compatibility predicate'
    );
  if (!Array.isArray(options.targets) || !options.targets.length) {
    issue(diagnostics, 'invalid_targets', 'targets', 'Provide external targets');
    return;
  }
  const seen = new Set();
  for (const [i, target] of options.targets.entries()) {
    const plane = target?.plane;
    if (
      !owner(target?.owner) ||
      !Number.isInteger(target.connectionId) ||
      target.connectionId < 0 ||
      typeof target.type !== 'string' ||
      !(plane instanceof Plane) ||
      [plane.origin, plane.xAxis, plane.zAxis].some(
        (v) => !v?.isVector3 || ![v.x, v.y, v.z].every(Number.isFinite)
      ) ||
      Math.abs(plane.xAxis.length() - 1) > 1e-6 ||
      Math.abs(plane.zAxis.length() - 1) > 1e-6 ||
      Math.abs(plane.xAxis.dot(plane.zAxis)) > 1e-6
    ) {
      issue(
        diagnostics,
        'invalid_target',
        `targets[${i}]`,
        'Expected a namespaced owner and finite orthonormal target frame/type'
      );
      continue;
    }
    const key = JSON.stringify([target.owner.namespace, target.owner.id, target.connectionId]);
    if (seen.has(key))
      issue(diagnostics, 'duplicate_target', `targets[${i}]`, 'Duplicate target reference');
    seen.add(key);
  }
  if (!Array.isArray(options.obstacles ?? []))
    issue(
      diagnostics,
      'invalid_obstacles',
      'obstacles',
      'Expected obstacle Parts with namespaced owners'
    );
  else
    for (const [i, obstacle] of (options.obstacles ?? []).entries()) {
      if (!owner(obstacle?.owner))
        issue(diagnostics, 'invalid_owner', `obstacles[${i}].owner`, 'Provide a namespaced owner');
      validateFramePart(obstacle?.part, `obstacles[${i}].part`, diagnostics);
    }
}
