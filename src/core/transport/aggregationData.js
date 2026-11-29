/** WaspJS — Aggregation record collections and ID conversion; JS transport helpers. */
import { ModelError } from '../../contracts/results.js';

/**
 * Read a serialized list or record dictionary as an array; missing values and
 * other types read as an empty list.
 * @internal
 * @param {unknown} value
 * @returns {unknown[]}
 */
export function aggregationListFromData(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'object') return Object.values(value);
  return [];
}

/**
 * Order placed Part records by aggregated_parts_sequence, or by record order when
 * the sequence is empty.
 * @internal
 * @param {unknown} value aggregated_parts as an array or ID-keyed dictionary
 * @param {Array<number|string>} [sequence=[]]
 * @returns {object[]}
 * @throws {ModelError} Invalid records, duplicate IDs or a sequence that does not match
 */
export function aggregationPartsFromData(value, sequence = []) {
  if (!value) return [];
  if (typeof value !== 'object') throw new ModelError('Invalid aggregated_parts');
  if (Array.isArray(value)) {
    if (!sequence?.length) return value;
    const recordsById = Object.fromEntries(value.map((record) => [record.id, record]));
    if (Object.keys(recordsById).length !== value.length)
      throw new ModelError('Duplicate part IDs');
    return aggregationPartsFromData(recordsById, sequence);
  }
  if (Array.isArray(sequence) && sequence.length > 0) {
    const keys = sequence.map(String);
    if (
      new Set(keys).size !== keys.length ||
      keys.length !== Object.keys(value).length ||
      keys.some((key) => !Object.hasOwn(value, key))
    ) {
      throw new ModelError('Invalid aggregated_parts_sequence: missing or duplicate part');
    }
    return keys.map((key) => value[key]);
  }
  return Object.values(value);
}

/**
 * Convert a serialized ID by Part.fromData's int-or-original convention. Missing
 * values become null and whole integer strings become numbers; other values, such
 * as "42-beam", pass through. IDs, ranges and references are not validated here.
 * @internal
 * @param {unknown} value Serialized ID
 * @returns {unknown} Converted ID or the original value
 */
export function idFromData(value) {
  if (value === null || value === undefined || value === '') return null;
  return typeof value === 'string' && /^[+-]?\d+$/.test(value) ? Number(value) : value;
}
