/** WaspJS tests — the public package entry point and its export list. */
import { describe, expect, it } from 'vitest';
import * as api from '../index.js';
import { Aggregation } from '../core/aggregation.js';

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
});
