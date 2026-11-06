/** WaspJS — checked advisory frame-analysis input policies. */
import { Part } from '../core/part.js';
import { issue } from './common.js';

/** @internal Validate runtime Parts without constructing or modifying model state. */
export function validateFramePart(part, path, diagnostics) {
  if (!(part instanceof Part) || !Array.isArray(part.connections)) {
    issue(diagnostics, 'invalid_part', path, 'Expected a runtime Part');
    return;
  }
  for (const [i, c] of part.connections.entries()) {
    if (
      !c?.plane ||
      c.id !== i ||
      [c.plane.origin, c.plane.xAxis, c.plane.zAxis].some(
        (v) => !v?.isVector3 || ![v.x, v.y, v.z].every(Number.isFinite)
      ) ||
      Math.abs(c.plane.xAxis.length() - 1) > 1e-6 ||
      Math.abs(c.plane.zAxis.length() - 1) > 1e-6 ||
      Math.abs(c.plane.xAxis.dot(c.plane.zAxis)) > 1e-6
    )
      issue(
        diagnostics,
        'invalid_frame',
        `${path}.connections[${i}]`,
        'Expected finite orthonormal authored frames and sequential IDs'
      );
  }
}

/** @internal Units declare model scale; no conversion or implicit physical-opening contract. */
export function validateFrameTolerances(options, diagnostics, positions = true) {
  if (typeof options.units !== 'string' || !options.units.trim())
    issue(diagnostics, 'invalid_units', 'units', 'Declare coordinate units');
  if (positions && (!Number.isFinite(options.positionTolerance) || options.positionTolerance < 0))
    issue(
      diagnostics,
      'invalid_tolerance',
      'positionTolerance',
      'Provide a finite nonnegative distance tolerance'
    );
  if (
    !Number.isFinite(options.angularTolerance) ||
    options.angularTolerance < 0 ||
    options.angularTolerance >= Math.PI
  )
    issue(
      diagnostics,
      'invalid_tolerance',
      'angularTolerance',
      'Provide a finite angular tolerance in radians below pi'
    );
}
