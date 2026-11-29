/** WaspJS — collider choice and read-only blockage test for placement; JS surface semantics. */
import { Collider } from '../collider.js';

/**
 * Collider used for placement checks. An empty simple collider falls back to the
 * display mesh; authored multi-variant colliders stay authoritative.
 * @internal
 * @param {import('../part.js').Part} part
 * @returns {Collider}
 */
export function placementCollider(part) {
  return part.collider && (part.collider.geometry.length || part.collider.multiple)
    ? part.collider
    : new Collider([part.geo]);
}

/**
 * Evaluate all obstacles together, keeping Collider variant semantics.
 * @internal
 * @param {import('../part.js').Part} part
 * @param {import('../part.js').Part[]} others
 * @returns {boolean} True when blocked
 */
export function placementBlocked(part, others) {
  return placementCollider(part).checkCollisionsById(
    others.map((other) => ({ collider: placementCollider(other) })),
    others.map((_, i) => i)
  );
}
