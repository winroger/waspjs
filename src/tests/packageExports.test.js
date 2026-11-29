/** WaspJS tests — the public package entry point, its export list and import side effects. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { acceleratedRaycast } from 'three-mesh-bvh';

// Captured before this file first imports the package, so the import itself is measured.
const prototypeOwners = [
  THREE.Mesh.prototype,
  THREE.Object3D.prototype,
  THREE.BufferGeometry.prototype,
  THREE.Raycaster.prototype,
  Object.prototype,
  Array.prototype,
];
const snapshot = () => ({
  globals: Object.getOwnPropertyNames(globalThis).sort(),
  prototypes: prototypeOwners.map((owner) =>
    Object.getOwnPropertyNames(owner).map((name) => [name, owner[name]])
  ),
});
const raycastBeforeImport = THREE.Mesh.prototype.raycast;
const beforeImport = snapshot();
const api = await import('../index.js');
const { Aggregation } = await import('../core/aggregation.js');

describe('package exports', () => {
  it('exports exactly the supported public API', () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        'Aggregation',
        'Attribute',
        'Collider',
        'Connection',
        'Graph',
        'ModelError',
        'Part',
        'Plane',
        'Rule',
        'RuleIndex',
        'Visualizer',
        'checkMeshesIntersection',
        'definitionFingerprint',
        'setDefinitionFingerprint',
        'generateRules',
        'importAggregation',
        'meshFromData',
        'meshToData',
        'planeToPlane',
        'transformFromData',
        'transformToData',
        'validateAggregationData',
        'validatePlacedState',
      ].sort()
    );
  });

  it('exports the core classes themselves and a ModelError that is an Error', () => {
    expect(api.Aggregation).toBe(Aggregation);
    expect(api.Visualizer).toBeTypeOf('function');
    expect(new api.ModelError('message')).toBeInstanceOf(Error);
  });

  it('changes no globals or Three.js prototypes on import', () => {
    expect(THREE.Mesh.prototype.raycast).toBe(raycastBeforeImport);
    expect(THREE.Mesh.prototype.raycast).not.toBe(acceleratedRaycast);
    expect(snapshot()).toEqual(beforeImport);
  });
});
