/** WaspJS tests — shared record copies, matrices and tolerant numeric comparisons. */
import { Matrix4 } from 'three';
import { expect } from 'vitest';

/** Deep copy of a JSON-like value. */
export const clone = (value) => globalThis.structuredClone(value);

/** JSON round trip: what a file save and reload delivers. */
export const json = (value) => JSON.parse(JSON.stringify(value));

/** Matrix from four row-major rows, as the GH fixtures store them. */
export const matrixFromRows = (rows) => new Matrix4().set(...rows.flat());

export const translation = (x = 0, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

/** Compare nested records with the same keys, numbers within `tolerance`. */
export function expectNumeric(actual, expected, tolerance = 1e-5, path = 'value') {
  if (typeof expected === 'number') {
    expect(typeof actual, path).toBe('number');
    expect(Math.abs(actual - expected), path).toBeLessThanOrEqual(tolerance);
  } else if (Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(true);
    expect(actual, path).toHaveLength(expected.length);
    expected.forEach((value, i) => expectNumeric(actual[i], value, tolerance, `${path}[${i}]`));
  } else if (expected !== null && typeof expected === 'object') {
    expect(Object.keys(actual).sort(), path).toEqual(Object.keys(expected).sort());
    for (const key of Object.keys(expected))
      expectNumeric(actual[key], expected[key], tolerance, `${path}.${key}`);
  } else {
    expect(actual, path).toEqual(expected);
  }
}

/** GH transports plane X/Y only; drop the derived Z axis of plane records before comparing. */
export function withoutPlaneZ(value) {
  if (Array.isArray(value)) return value.map(withoutPlaneZ);
  if (!value || typeof value !== 'object') return value;
  const isPlane = 'origin' in value && 'xaxis' in value && 'yaxis' in value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !(isPlane && key === 'zaxis'))
      .map(([key, item]) => [key, withoutPlaneZ(item)])
  );
}

/**
 * BVH construction may reorder a mesh's triangle list. Sort the faces of mesh records,
 * keeping vertex order and winding, so meshes compare as directed triangle sets.
 */
export function sortFaces(value) {
  if (Array.isArray(value)) return value.map(sortFaces);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'faces' && 'vertices' in value
        ? [...item].sort((a, b) => a.join(',').localeCompare(b.join(',')))
        : sortFaces(item),
    ])
  );
}

/** The error a call throws; fails the test when it returns. */
export function thrown(call) {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
}
