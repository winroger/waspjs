/** WaspJS — shared wire-record helpers for model fromData readers. */
import { ModelError } from '../../contracts/results.js';

/**
 * Check that a value is a plain record object (not null or an array).
 * @internal
 * @param {unknown} value
 * @returns {boolean}
 */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Independent copy of kept unknown keys; skips the deep clone when there are none,
 * which keeps large rule sets cheap to serialize.
 * @internal
 * @param {Record<string, unknown>} extra
 * @returns {Record<string, unknown>}
 */
export function copyExtra(extra) {
  for (const _ in extra) return globalThis.structuredClone(extra);
  return {};
}

/**
 * Split a wire record into the keys its class reads and an independent copy of
 * the rest, which the class keeps as `_extraData` for a lossless round trip.
 * `known` is `data` itself or holds references into it; only `extra` is copied.
 * Both are read-only for callers.
 * @internal
 * @param {unknown} data Wire record
 * @param {ReadonlySet<string>} knownKeys The class's KNOWN_KEYS
 * @param {string} [label='record'] Record name for the error message
 * @returns {{ known: Record<string, any>, extra: Record<string, unknown> }}
 * @throws {ModelError} `data` is not a record object
 */
export function splitRecord(data, knownKeys, label = 'record') {
  if (!isRecord(data)) throw new ModelError(`Expected a ${label} record`, 'invalid_record');
  let known = data;
  let extra = null;
  // Most records have only known keys; they are then read in place without copying.
  for (const key of Object.keys(data)) {
    if (knownKeys.has(key)) continue;
    if (!extra) {
      extra = {};
      known = {};
      for (const knownKey of Object.keys(data)) {
        if (knownKeys.has(knownKey)) known[knownKey] = data[knownKey];
      }
    }
    extra[key] = data[key];
  }
  return { known, extra: extra ? globalThis.structuredClone(extra) : {} };
}

/**
 * Run a nested reader and prefix the path of a ModelError it throws, so errors
 * name the location inside the outer record (`connections[2].plane.xaxis`).
 * @internal
 * @template T
 * @param {string} path Location of the nested record in the outer record
 * @param {() => T} read
 * @returns {T}
 * @throws {ModelError} Rethrown from `read` with the prefixed path
 */
export function readNested(path, read) {
  try {
    return read();
  } catch (error) {
    prefixErrorPath(error, path);
    throw error;
  }
}

/**
 * Prefix the path of a ModelError with the location of its record; other errors
 * are left unchanged.
 * @internal
 * @param {unknown} error
 * @param {string} path Location of the nested record in the outer record
 * @returns {void}
 */
export function prefixErrorPath(error, path) {
  if (!(error instanceof ModelError)) return;
  const separator = !error.path || error.path.startsWith('[') ? '' : '.';
  error.path = `${path}${separator}${error.path}`;
}

/**
 * Read a serialized integer: a safe integer or a whole integer string token.
 * Unlike a bare parseInt, partial tokens such as "1.5" or "2a" are rejected.
 * @internal
 * @param {unknown} value
 * @param {string} path Field location for the error
 * @param {string} [code='invalid_connection_id']
 * @returns {number}
 * @throws {ModelError} The value is not an integer
 */
export function integerFromData(value, path, code = 'invalid_connection_id') {
  const integer =
    typeof value === 'string' && /^[+-]?\d+$/.test(value) ? parseInt(value, 10) : value;
  if (!Number.isSafeInteger(integer))
    throw new ModelError(`Expected an integer ${path}`, code, path);
  return integer;
}

/**
 * Read a serialized finite number: a number, or a whole decimal number string such
 * as "1", "-0.5" or "2e-3", which GH float() also reads. Unlike parseFloat, partial
 * tokens such as "1abc", empty strings and non-numeric values (null, booleans,
 * arrays) are rejected.
 * @internal
 * @param {unknown} value
 * @param {string} path Field location for the error
 * @param {string} code Diagnostic code for the error
 * @param {string} message Error message
 * @returns {number}
 * @throws {ModelError} The value is not a finite number or numeric string
 */
export function numberFromData(value, path, code, message) {
  const number =
    typeof value === 'string' && /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value)
      ? Number(value)
      : value;
  if (typeof number !== 'number' || !Number.isFinite(number))
    throw new ModelError(message, code, path);
  return number;
}
