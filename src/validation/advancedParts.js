/** WaspJS — explicit authoring checks for the currently supported AdvancedPart subset. */
import * as THREE from 'three';
import { Collider } from '../core/collider.js';
import { validateColliderCreation } from './colliders.js';
import { issue } from './common.js';

/** @internal Capability checks here are additive to runtime unsupported-feature gates. */
export function validateAdvancedPartCreation(options) {
  const diagnostics = [];
  for (const key of ['supports', 'subParts', 'adjacencyConstraints', 'orientationConstraints']) {
    const value = options[key];
    if (value !== undefined && (!Array.isArray(value) || value.length))
      issue(
        diagnostics,
        'unsupported_feature',
        key,
        'Only the empty supported collection is implemented'
      );
  }
  if (options.field != null && (typeof options.field !== 'string' || !options.field.length))
    issue(diagnostics, 'invalid_field', 'field', 'Use a Field channel name or null');
  const additional = options.additionalCollider;
  if (additional != null) {
    if (!(additional instanceof Collider) && !(additional instanceof THREE.Mesh))
      issue(diagnostics, 'invalid_collider', 'additionalCollider', 'Use a Collider, Mesh or null');
    else {
      const args =
        additional instanceof Collider
          ? additional
          : { geometry: [additional], multiple: false, checkAll: false, connections: [] };
      const issues = validateColliderCreation(args);
      issues.forEach((d) => {
        d.path = `additionalCollider${d.path ? '.' + d.path : ''}`;
      });
      diagnostics.push(...issues);
      if (
        additional instanceof Collider &&
        (!Array.isArray(additional.validConnections) ||
          Array.from(additional.validConnections).some(
            (i) => !Number.isSafeInteger(i) || i < 0 || i >= additional.geometry?.length
          ))
      ) {
        issue(
          diagnostics,
          'invalid_collider_indices',
          'additionalCollider.validConnections',
          'Invalid collider geometry indices'
        );
      }
    }
  }
  return diagnostics;
}
