/** WaspJS — serialized geometry shape checks for checked workflows; JS-specific. */
import { modelError } from '../contracts/results.js';

/**
 * Check that a frame record is an object before Plane.fromData reads it.
 * @internal
 * @param {unknown} value
 * @param {string} path
 * @throws {TypeError} Marked as an expected invalid_plane model error
 */
export function assertPlaneDataRecord(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw modelError(new TypeError('Expected a serialized frame record'), 'invalid_plane', path);
  }
}
