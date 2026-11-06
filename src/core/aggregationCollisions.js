/** WaspJS — read-only directed collider blockage reports for editor diagnostics. */
import { supportedMode } from './aggregationMode.js';
import { placementBlocked } from './geometry/placementCollision.js';

/** Reports pairwise blockage in either direction; does not change collision enforcement. @internal */
export function collisionReport(assembly) {
  const mode = supportedMode(assembly.mode),
    report = [];
  for (const [i, first] of assembly.aggregatedParts.entries()) {
    for (const second of assembly.aggregatedParts.slice(i + 1)) {
      const firstBlocked = placementBlocked(first, [second], mode);
      const secondBlocked = placementBlocked(second, [first], mode);
      if (firstBlocked || secondBlocked)
        report.push({ firstId: first.id, secondId: second.id, firstBlocked, secondBlocked });
    }
  }
  return report;
}
