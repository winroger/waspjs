/** WaspJS — checked Collider creation. GH component: Wasp_Collider.py. */
import { Collider } from '../core/collider.js';
import { copyMesh } from '../core/geometry/meshes.js';
import { validateColliderCreation } from '../validation/colliders.js';
import { issue, validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Create independent model-coordinate collision meshes and frames; materials stay shared.
 * Empty geometry fails; null flags use GH defaults. Connections, when supplied, match meshes.
 * @param {object} options
 * @param {import('three').Mesh[]} options.geometry
 * @param {boolean|null} [options.multiple=false]
 * @param {boolean|null} [options.checkAll=false]
 * @param {import('../core/connection.js').Connection[]} [options.connections=[]]
 * @returns {{value: Collider|null, diagnostics: object[]}} Errors prevent a value; complexity is advisory
 */
export function createCollider(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['geometry', 'multiple', 'checkAll', 'connections'], diagnostics))
    return { value: null, diagnostics };
  const { geometry, multiple = false, checkAll = false, connections = [] } = options;
  const inputs = {
    geometry,
    multiple: multiple ?? false,
    checkAll: checkAll ?? false,
    connections,
  };
  diagnostics.push(...validateColliderCreation(inputs));
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const value = new Collider(
      geometry.map(copyMesh),
      inputs.multiple,
      inputs.checkAll,
      connections.map((c) => c.copy())
    );
    if (value.facesCount > 1000)
      issue(
        diagnostics,
        'complex_collider',
        'geometry',
        'Collider exceeds 1000 triangles',
        'warning'
      );
    return { value, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
