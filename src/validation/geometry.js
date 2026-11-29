/**
 * WaspJS — explicit serialized geometry checks for checked workflows.
 * JS-specific checks, called from validation/Operations, not from core constructors.
 */
import { modelError } from '../contracts/results.js';

/** @internal Check serialized input shape before calling the prepared Plane reader. */
export function assertPlaneDataRecord(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw modelError(new TypeError('Expected a serialized frame record'), 'invalid_plane', path);
  }
}
