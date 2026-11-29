/** WaspJS — shared collider choice and read-only blockage queries; JS surface semantics. */
import { Collider } from '../collider.js';

/** Existing simple-empty-collider fallback; authored multi-variant colliders stay authoritative. @internal */
export function placementCollider(part) {
  return part.collider && (part.collider.geometry.length || part.collider.multiple)
    ? part.collider
    : new Collider([part.geo]);
}

/** Evaluate all obstacles together, preserving Collider variant availability semantics. @internal */
export function placementBlocked(part, others) {
  return placementCollider(part).checkCollisionsById(
    others.map((other) => ({ collider: placementCollider(other) })),
    others.map((_, i) => i)
  );
}
