/** WaspJS — Serialized PartCatalog list/flag checks; JS transport helpers. */
import { ModelError } from '../../contracts/results.js';

/**
 * JS-specific serialized PartCatalog shape check, called by its transport reader.
 * Creation workflow validation lives separately; mutable-stock rules remain model behavior.
 * @internal Not exported at the package root.
 * @param {object} data Transport record
 * @throws {Error} Serialized lists/names or flags are malformed
 */
export function assertPartCatalogData(data) {
  if (
    !Array.isArray(data?.parts) ||
    !Array.isArray(data.amounts) ||
    data.parts.length !== data.amounts.length ||
    Array.from(data.parts).some((name) => typeof name !== 'string' || !name.length) ||
    new Set(data.parts).size !== data.parts.length
  )
    throw new ModelError('Invalid PartCatalog names or amounts');
  if (typeof data.is_limited !== 'boolean' || typeof data.is_adaptive !== 'boolean') {
    throw new ModelError('PartCatalog requires boolean is_limited/is_adaptive flags');
  }
}
