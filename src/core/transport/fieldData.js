/** WaspJS — Scalar Field grid/record checks and conversion; JS transport helpers. */
import { ModelError } from '../../contracts/results.js';

import * as THREE from 'three';
import { Plane } from '../plane.js';
import { meshFromData } from './meshData.js';

/**
 * JS-specific scalar-grid data contract, shared by transport and checked workflows.
 * Accepts Vector3 points or serialized XYZ triples and a prepared canonical frame.
 * No authoring names, memory policy or model construction; never called by Field's constructor.
 * @internal Throws with a grid-relative path; not exported at the package root.
 */
export function assertScalarFieldGrid(pts, count, resolution, plane) {
  const fail = (path, message) => {
    throw new ModelError(message, 'invalid_grid', path);
  };
  if (!Array.isArray(count) || count.length !== 3) fail('count', 'Invalid Field XYZ counts');
  for (let i = 0; i < 3; i++) {
    if (!Number.isSafeInteger(count[i]) || count[i] < 1) fail('count', 'Invalid Field XYZ counts');
  }
  const total = count[0] * count[1] * count[2];
  if (!Number.isSafeInteger(total)) fail('count', 'Invalid Field XYZ counts');
  if (!Number.isFinite(resolution) || resolution <= 0)
    fail('resolution', 'Field resolution must be positive');
  if (!Array.isArray(pts) || pts.length !== total) fail('pts', 'Field point/count mismatch');
  // Preserve the reader's grid tolerance without overflowing the intermediate scale.
  const tolerance = Math.max(1e-8, resolution * 1e-8 * Math.max(...count));
  if (!Number.isFinite(tolerance)) fail('resolution', 'Field extent must be finite');
  const axes = [plane.xAxis, plane.yAxis, plane.zAxis];
  for (let i = 0; i < total; i++) {
    const point = pts[i];
    if (Array.isArray(point) && point.length !== 3) fail(`pts[${i}]`, 'Invalid Field points');
    const xyz = Array.isArray(point) ? point : [point?.x, point?.y, point?.z];
    if (![xyz[0], xyz[1], xyz[2]].every(Number.isFinite)) fail(`pts[${i}]`, 'Invalid Field points');
    const offsets = [
      i % count[0],
      Math.floor(i / count[0]) % count[1],
      Math.floor(i / (count[0] * count[1])),
    ];
    const expected = ['x', 'y', 'z'].map(
      (key) =>
        plane.origin[key] +
        offsets.reduce((sum, n, axis) => sum + n * resolution * axes[axis][key], 0)
    );
    if (
      !expected.every(Number.isFinite) ||
      Math.hypot(...expected.map((n, axis) => n - xyz[axis])) > tolerance
    ) {
      fail(`pts[${i}]`, 'Field points do not match its regular grid/plane');
    }
  }
}

/**
 * JS-specific serialized Field checks/conversion for Field.fromData.
 * Preserves the scalar transport contract separately from new-authoring policies.
 * @internal No creation budget or reserved-name policy applies to imported records.
 */
export function fieldInputsFromData(data) {
  if (data?.name !== null && (typeof data?.name !== 'string' || !data.name.length))
    throw new ModelError('Field name must be a nonempty string or null');
  if (!Array.isArray(data.pts) || !Array.isArray(data.values) || !Array.isArray(data.boundaries))
    throw new ModelError('Invalid Field points/values/boundaries');
  for (let i = 0; i < data.pts.length; i++) {
    if (!Array.isArray(data.pts[i]) || data.pts[i].length !== 3)
      throw new ModelError('Invalid Field points');
  }
  const plane = Plane.fromData(data.plane);
  assertScalarFieldGrid(data.pts, data.count, data.resolution, plane);
  return {
    pts: data.pts.map((p) => new THREE.Vector3(...p)),
    plane,
    boundaries: data.boundaries.map(meshFromData),
  };
}
