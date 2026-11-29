/** WaspJS — serialized geometry shape checks for checked workflows; JS-specific. */
import { ModelError } from '../contracts/results.js';

/**
 * Check that a frame record is an object before Plane.fromData reads it.
 * @internal
 * @param {unknown} value
 * @param {string} path
 * @throws {ModelError} invalid_plane
 */
export function assertPlaneDataRecord(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ModelError('Expected a serialized frame record', 'invalid_plane', path);
  }
}
