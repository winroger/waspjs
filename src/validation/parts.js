/**
 * WaspJS — explicit Basic Part workflow validation and advisory diagnostics.
 * GH-Wasp component reference: Wasp_Basic Part.py. Core accepts prepared inputs.
 */
import * as THREE from 'three';
import { prepareAttributeRecords } from './attributes.js';
import { Collider } from '../core/collider.js';
import { Connection } from '../core/connection.js';
import { assertTriangleMesh } from './geometry.js';
import { assertConnectionPlane } from './connections.js';
import { issue, validateName, inputDiagnostic } from './common.js';

/**
 * Validate authoring inputs and prepare attribute records without touching model state.
 * Empty/missing colliders are valid on some direct-core paths, but not this workflow.
 * Defaults and later mesh/collider conversion are owned by the calling Operation.
 * @internal
 */
export function validatePartCreation({
  name,
  geometry,
  connections,
  collider,
  attributes,
  tolerance,
}) {
  const diagnostics = [];
  const checkedMeshes = new Set();
  const checkMesh = (mesh, path) => {
    if (checkedMeshes.has(mesh)) return;
    try {
      assertTriangleMesh(mesh, path);
      const positions = mesh.geometry.getAttribute('position');
      const triangles = mesh.geometry.index?.count ?? positions?.count ?? 0;
      if (!positions || positions.count < 3 || triangles === 0) {
        issue(diagnostics, 'invalid_vertices', path, 'Authoring requires a nonempty triangle mesh');
      } else checkedMeshes.add(mesh);
    } catch (error) {
      inputDiagnostic(diagnostics, error);
    }
  };
  const checkConnections = (items, path) => {
    if (!Array.isArray(items)) {
      issue(diagnostics, 'invalid_connections', path, 'Expected an array of Connections');
      return;
    }
    Array.from(items).forEach((connection, i) => {
      const entry = `${path}[${i}]`;
      if (!(connection instanceof Connection)) {
        issue(diagnostics, 'invalid_connection', entry, 'Expected a WaspJS Connection');
        return;
      }
      try {
        assertConnectionPlane(connection.plane, `${entry}.plane`);
      } catch (error) {
        inputDiagnostic(diagnostics, error);
      }
      try {
        assertConnectionPlane(connection.flipPlane, `${entry}.flip_plane`);
      } catch (error) {
        inputDiagnostic(diagnostics, error);
      }
      validateName(connection.type, `${entry}.type`, diagnostics, true);
    });
  };
  validateName(name, 'name', diagnostics);
  checkMesh(geometry, 'geometry');
  checkConnections(connections, 'connections');
  if (collider instanceof Collider) {
    if (!Array.isArray(collider.geometry) || collider.geometry.length === 0) {
      issue(
        diagnostics,
        'invalid_collider',
        'collider.geometry',
        'Provide at least one explicit collider mesh'
      );
    } else
      Array.from(collider.geometry).forEach((mesh, i) =>
        checkMesh(mesh, `collider.geometry[${i}]`)
      );
    if (typeof collider.multiple !== 'boolean' || typeof collider.checkAll !== 'boolean') {
      issue(diagnostics, 'invalid_collider_flags', 'collider', 'Collider flags must be boolean');
    }
    checkConnections(collider.connections, 'collider.connections');
    if (
      collider.multiple &&
      Array.isArray(collider.connections) &&
      collider.connections.length &&
      collider.connections.length !== collider.geometry?.length
    ) {
      issue(
        diagnostics,
        'connection_count_mismatch',
        'collider.connections',
        'Alternative collider meshes and associated connections must match'
      );
    }
    if (
      !Array.isArray(collider.validConnections) ||
      Array.from(collider.validConnections).some(
        (i) => !Number.isSafeInteger(i) || i < 0 || i >= (collider.geometry?.length ?? 0)
      )
    ) {
      issue(
        diagnostics,
        'invalid_collider_indices',
        'collider.validConnections',
        'Expected valid collider geometry indices'
      );
    }
  } else if (collider instanceof THREE.Mesh) checkMesh(collider, 'collider');
  else issue(diagnostics, 'invalid_collider', 'collider', 'Provide an explicit Collider or mesh');
  if (!Number.isFinite(tolerance) || tolerance <= 0)
    issue(
      diagnostics,
      'invalid_tolerance',
      'tolerance',
      'Expected a positive finite model-unit tolerance'
    );
  const preparedAttributes = prepareAttributeRecords(attributes, diagnostics);
  return { diagnostics, attributes: preparedAttributes };
}

/** @internal Check computed values and collect component advice before publishing a result. */
export function validateCreatedPart(part, tolerance) {
  const diagnostics = [];
  if (!Number.isFinite(part.dim) || !part.center.toArray().every(Number.isFinite)) {
    issue(
      diagnostics,
      'invalid_extent',
      'geometry',
      'Geometry exceeds finite centroid/dimension arithmetic'
    );
    return diagnostics;
  }
  if (part.collider.facesCount > 1000)
    issue(
      diagnostics,
      'complex_collider',
      'collider',
      'Collider has more than 1000 triangles; consider a simpler collision mesh',
      'warning'
    );
  if (part.dim < tolerance * 10)
    issue(
      diagnostics,
      'small_part',
      'geometry',
      'Part radius is below ten times the model tolerance; review model scale or tolerance',
      'warning'
    );
  return diagnostics;
}
