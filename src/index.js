/** WaspJS — public package exports; everything not listed here is internal. */
export { Aggregation } from './core/aggregation.js';
export { Attribute } from './core/attributes.js';
export { Collider } from './core/collider.js';
export { Connection } from './core/connection.js';
export { Graph } from './core/graph.js';
export { Part } from './core/part.js';
export { Plane } from './core/plane.js';
export { Rule } from './core/rule.js';
export { Visualizer } from './core/visualizer.js';
export { ModelError } from './contracts/results.js';

export { checkMeshesIntersection } from './core/geometry/collision.js';
export { planeToPlane } from './core/geometry/transforms.js';
export { meshToData, meshFromData } from './core/transport/meshData.js';
export { transformToData, transformFromData } from './core/transport/matrixData.js';

export { generateRules } from './operations/generateRules.js';
export { importAggregation } from './operations/importAggregation.js';
export {
  definitionFingerprint,
  setDefinitionFingerprint,
} from './core/transport/definitionFingerprint.js';
export { RuleIndex } from './core/ruleIndex.js';
export { validateAggregationData } from './validation/imports.js';
export { validatePlacedState } from './validation/placedState.js';

// Type-only exports of the JSDoc record, option and result shapes; no runtime values.
// eslint-disable-next-line import/export -- the module holds JSDoc typedefs only
export * from './types/index.js';
