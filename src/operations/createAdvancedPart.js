/** WaspJS — checked supported AdvancedPart authoring. GH component: Wasp_Advanced Part.py. */
import { AdvancedPart } from '../core/part.js';
import { Collider } from '../core/collider.js';
import { copyMesh } from '../core/geometry/meshes.js';
import { createPart } from './createPart.js';
import { validateAdvancedPartCreation } from '../validation/advancedParts.js';
import { validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Prepare independent base geometry and optional additional collider; no automatic collider generation.
 * Supports, hierarchy, adjacency and orientation inputs must be empty. This does not enable modes.
 * @param {object} options
 * @param {string} options.name
 * @param {import('three').Mesh} options.geometry
 * @param {Collider|import('three').Mesh} options.collider Explicit primary geometry
 * @param {import('../core/connection.js').Connection[]} [options.connections=[]]
 * @param {unknown[]} [options.attributes=[]]
 * @param {number} [options.tolerance=0.002] Model-unit warning threshold
 * @param {Collider|import('three').Mesh|null} [options.additionalCollider=null]
 * @param {string|null} [options.field=null] Channel metadata, not a mode switch
 * @param {unknown[]} [options.supports=[]] Empty supported subset
 * @param {unknown[]} [options.subParts=[]] Empty supported subset
 * @param {unknown[]} [options.adjacencyConstraints=[]] Empty supported subset
 * @param {unknown[]} [options.orientationConstraints=[]] Empty supported subset
 * @returns {{value: AdvancedPart|null, diagnostics: object[]}} Model-coordinate copy, shared materials
 */
export function createAdvancedPart(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      [
        'name',
        'geometry',
        'connections',
        'collider',
        'attributes',
        'tolerance',
        'additionalCollider',
        'field',
        'supports',
        'subParts',
        'adjacencyConstraints',
        'orientationConstraints',
      ],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  diagnostics.push(...validateAdvancedPartCreation(options));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  const basic = createPart(
    Object.fromEntries(
      Object.entries(options).filter(([key]) =>
        ['name', 'geometry', 'connections', 'collider', 'attributes', 'tolerance'].includes(key)
      )
    )
  );
  diagnostics.push(...basic.diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const part = basic.value;
    const extra =
      options.additionalCollider == null
        ? null
        : options.additionalCollider instanceof Collider
          ? options.additionalCollider.copy()
          : new Collider([copyMesh(options.additionalCollider)]);
    const value = new AdvancedPart(
      part.name,
      part.geo,
      part.connections,
      part.collider,
      part.attributes,
      extra,
      [],
      part.dim,
      null,
      options.field ?? null
    );
    return { value, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
