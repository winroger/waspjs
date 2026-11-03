/**
 * WaspJS — checked basic Part authoring with an explicit collider.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Basic Part.py::main.
 * Compatibility limitation: automatic collider generation is not implemented.
 */
import { Part } from '../core/part.js';
import { Collider } from '../core/collider.js';
import { copyMesh } from '../core/geometry/meshes.js';
import { validatePartCreation, validateCreatedPart } from '../validation/parts.js';
import { validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Validate, prepare independent inputs, and invoke the GH-aligned core constructor.
 * GH-Wasp difference: explicit nonempty collider, independent buffers/connections,
 * and diagnostic results instead of GH messages. Materials remain shared.
 * Tolerance controls advice only; coordinates and collision geometry are unchanged.
 * @param {object} options
 * @param {string} options.name Nonempty; no _, |, > or spaces
 * @param {import('three').Mesh} options.geometry Plain triangle BufferGeometry mesh
 * @param {import('../core/connection.js').Connection[]} [options.connections=[]]
 * @param {Collider|import('three').Mesh} options.collider Explicit collision geometry
 * @param {Array<unknown>} [options.attributes=[]] Supported JSON or Attribute instances
 * @param {number} [options.tolerance=0.002] Positive model-unit advice threshold
 * @returns {{value: Part|null, diagnostics: Array<{severity: string, code: string, path: string, message: string}>}}
 */
export function createPart(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['name', 'geometry', 'connections', 'collider', 'attributes', 'tolerance'],
      diagnostics
    )
  ) {
    return { value: null, diagnostics };
  }
  const {
    name,
    geometry,
    connections = [],
    collider,
    attributes = [],
    tolerance = 0.002,
  } = options;
  const checked = validatePartCreation({
    name,
    geometry,
    connections,
    collider,
    attributes,
    tolerance,
  });
  diagnostics.push(...checked.diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    // Core retains inputs and assigns connection owners. Copy before invoking it.
    const collision =
      collider instanceof Collider ? collider.copy() : new Collider([copyMesh(collider)]);
    const value = new Part(
      name,
      copyMesh(geometry),
      connections.map((connection) => connection.copy()),
      collision,
      checked.attributes
    );
    diagnostics.push(...validateCreatedPart(value, tolerance));
    return { value: hasErrors(diagnostics) ? null : value, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
