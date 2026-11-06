/** WaspJS — shared collider choice and read-only blockage queries; JS surface semantics. */
import { Collider } from '../collider.js';
import { AdvancedPart } from '../part.js';

/** Existing simple-empty-collider fallback; authored multi-variant colliders stay authoritative. @internal */
export function placementCollider(part) {
  return part.collider && (part.collider.geometry.length || part.collider.multiple)
    ? part.collider
    : new Collider([part.geo]);
}

/** Evaluate all obstacles together, preserving Collider variant availability semantics. @internal */
export function placementBlocked(part, others, mode, primary = true) {
  if (part instanceof AdvancedPart) part._assertSupported();
  for (const other of others) if (other instanceof AdvancedPart) other._assertSupported();
  if (
    primary &&
    placementCollider(part).checkCollisionsById(
      others.map((other) => ({ collider: placementCollider(other) })),
      others.map((_, i) => i)
    )
  )
    return true;
  if (mode === 1 && part instanceof AdvancedPart && part.additionalCollider) {
    const add = part.additionalCollider;
    const probe = new Collider(add.geometry, add.multiple, add.checkAll, add.connections, []);
    return probe.checkCollisionsById(
      others,
      others.map((_, i) => i)
    );
  }
  return false;
}
