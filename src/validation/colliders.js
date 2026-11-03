/** WaspJS — explicit Collider authoring checks, from GH Wasp_Collider component. */
import { Connection } from '../core/connection.js';
import { assertTriangleMesh } from './geometry.js';
import { assertConnectionPlane } from './connections.js';
import { issue, inputDiagnostic } from './common.js';

/** @internal Defaults/ownership are supplied by the Operation. */
export function validateColliderCreation({ geometry, multiple, checkAll, connections }) {
  const diagnostics = [];
  if (!Array.isArray(geometry) || !geometry.length)
    issue(diagnostics, 'invalid_geometry', 'geometry', 'Provide collider geometry');
  else
    Array.from(geometry).forEach((mesh, i) => {
      try {
        assertTriangleMesh(mesh, `geometry[${i}]`);
        if (!(mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0)) {
          issue(diagnostics, 'empty_mesh', `geometry[${i}]`, 'Provide nonempty collider triangles');
        }
      } catch (error) {
        inputDiagnostic(diagnostics, error);
      }
    });
  if (typeof multiple !== 'boolean' || typeof checkAll !== 'boolean')
    issue(diagnostics, 'invalid_flags', '', 'Collider flags must be boolean');
  if (!Array.isArray(connections))
    issue(diagnostics, 'invalid_connections', 'connections', 'Expected a connection array');
  else {
    if (connections.length && connections.length !== geometry?.length)
      issue(
        diagnostics,
        'connection_count_mismatch',
        'connections',
        'Collider geometries and connections must match'
      );
    Array.from(connections).forEach((connection, i) => {
      if (!(connection instanceof Connection))
        issue(diagnostics, 'invalid_connection', `connections[${i}]`, 'Expected a Connection');
      else {
        try {
          assertConnectionPlane(connection.plane, `connections[${i}].plane`);
        } catch (error) {
          inputDiagnostic(diagnostics, error);
        }
      }
    });
  }
  return diagnostics;
}
