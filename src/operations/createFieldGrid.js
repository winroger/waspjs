/** WaspJS — checked oriented grid creation. GH component: Wasp_Field Points.py. */
import * as THREE from 'three';
import { Field } from '../core/field.js';
import { Plane } from '../core/plane.js';
import { assertScalarFieldGrid } from '../core/transport/fieldData.js';
import { fieldBoundaryBounds } from '../core/geometry/meshes.js';
import {
  DEFAULT_MAX_FIELD_SAMPLES,
  validateFieldBoundaries,
  validateFieldBudget,
  validateFieldPlane,
} from '../validation/fields.js';
import { hasErrors, inputDiagnostic, issue, validateOptions } from '../validation/common.js';

/**
 * Create an independently owned, unpopulated Field (name null) around mesh bounds.
 * Grid origin is the minimum corner in the supplied frame; points are X-fastest.
 * GH default spacing is the oriented X extent / 10; zero X extent needs explicit spacing.
 * Open/degenerate meshes define bounds only. Local pose is included, scene parents excluded.
 * GH-Wasp difference: counts near integers absorb double roundoff before ceil + 1.
 * @param {object} options
 * @param {THREE.Mesh[]} options.boundaries Nonempty finite triangle buffers
 * @param {number|null} [options.resolution] Positive spacing in model units
 * @param {Plane|null} [options.plane] World XY by default
 * @param {number} [options.maxSamples=1000000] Allocation cap checked before creating points
 * @returns {{value: Field|null, diagnostics: object[]}}
 */
export function createFieldGrid(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['boundaries', 'resolution', 'plane', 'maxSamples'], diagnostics))
    return { value: null, diagnostics };
  const { boundaries, resolution, maxSamples = DEFAULT_MAX_FIELD_SAMPLES } = options;
  const plane =
    options.plane ??
    new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
  validateFieldBoundaries(boundaries, 'boundaries', diagnostics, true);
  validateFieldPlane(plane, 'plane', diagnostics);
  validateFieldBudget([1, 1, 1], maxSamples, diagnostics);
  if (resolution != null && (!Number.isFinite(resolution) || resolution <= 0))
    issue(diagnostics, 'invalid_resolution', 'resolution', 'Expected finite positive spacing');
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const bounds = fieldBoundaryBounds(boundaries, plane);
    const spans = bounds.getSize(new THREE.Vector3()).toArray();
    const spacing = resolution ?? spans[0] / 10;
    if (
      ![...bounds.min.toArray(), ...bounds.max.toArray(), ...spans].every(Number.isFinite) ||
      !Number.isFinite(spacing) ||
      spacing <= 0
    ) {
      issue(
        diagnostics,
        'invalid_bounds',
        'resolution',
        'Bounds/spacing must be finite; a zero X extent requires explicit positive resolution'
      );
      return { value: null, diagnostics };
    }
    if (resolution == null)
      issue(
        diagnostics,
        'default_resolution',
        'resolution',
        `Using oriented X extent / 10: ${spacing} model units`,
        'warning'
      );
    const count = spans.map((span) => {
      const steps = span / spacing,
        nearest = Math.round(steps);
      return (
        Math.ceil(
          Math.abs(steps - nearest) <= 128 * Number.EPSILON * Math.max(1, Math.abs(steps))
            ? nearest
            : steps
        ) + 1
      );
    });
    validateFieldBudget(count, maxSamples, diagnostics);
    if (hasErrors(diagnostics)) return { value: null, diagnostics };
    const frame = plane.clone();
    frame.origin
      .addScaledVector(plane.xAxis, bounds.min.x)
      .addScaledVector(plane.yAxis, bounds.min.y)
      .addScaledVector(plane.zAxis, bounds.min.z);
    const pts = [];
    for (let z = 0; z < count[2]; z++) {
      for (let y = 0; y < count[1]; y++) {
        for (let x = 0; x < count[0]; x++) {
          pts.push(
            frame.origin
              .clone()
              .addScaledVector(frame.xAxis, x * spacing)
              .addScaledVector(frame.yAxis, y * spacing)
              .addScaledVector(frame.zAxis, z * spacing)
          );
        }
      }
    }
    assertScalarFieldGrid(pts, count, spacing, frame);
    return { value: new Field(null, pts, count, spacing, frame, [], boundaries), diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
