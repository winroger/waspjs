/**
 * WaspJS — public package exports. Internal host adapters remain private.
 */
// UTILITIES
export { checkMeshesIntersection } from './core/geometry/collision.js';
export { meshToData, meshFromData } from './core/transport/meshData.js';
export { transformToData, transformFromData } from './core/transport/matrixData.js';
export { planeToPlane } from './core/geometry/transforms.js';

// CORE CLASSES
export { Aggregation } from './core/aggregation.js';
export { Attribute } from './core/attributes.js';
export { Graph } from './core/graph.js';
export { Collider } from './core/collider.js';
export { Connection } from './core/connection.js';
export { Part } from './core/part.js';
export { Plane } from './core/plane.js';
export { Rule } from './core/rule.js';
export { Visualizer } from './core/visualizer.js';
export { ModelError } from './contracts/results.js';

// OPERATIONS
export { generateRules } from './operations/generateRules.js';
export { importAggregation } from './operations/importAggregation.js';
