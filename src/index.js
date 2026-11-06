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
export { Attribute, SmartAttribute } from './core/attributes.js';
export { Graph } from './core/graph.js';
export { Collider } from './core/collider.js';
export { Connection } from './core/connection.js';
export { Part, AdvancedPart } from './core/part.js';
export { PartCatalog } from './core/partCatalog.js';
export { Plane } from './core/plane.js';
export { Field } from './core/field.js';
export { Rule } from './core/rule.js';
export { Visualizer } from './core/visualizer.js';
export * from './types/index.js';

// OPERATIONS
export { generateRules } from './operations/generateRules.js';
export { loadAggregation } from './operations/loadAggregation.js';
export { getValidSmartAttributes } from './operations/getValidSmartAttributes.js';
export { createPartCatalog } from './operations/createPartCatalog.js';
export { createPart } from './operations/createPart.js';
export { createConnectionsFromPlanes } from './operations/createConnectionsFromPlanes.js';

export { createCollider } from './operations/createCollider.js';
export { createRule } from './operations/createRule.js';
export { parseRule } from './operations/parseRule.js';
export { createAttribute } from './operations/createAttribute.js';
export { createSmartAttribute } from './operations/createSmartAttribute.js';
export { createAdvancedPart } from './operations/createAdvancedPart.js';

export { getAttributeValuesByName } from './operations/getAttributeValuesByName.js';
export { filterPartsByName } from './operations/filterPartsByName.js';
export { createFieldGrid } from './operations/createFieldGrid.js';
export { createField } from './operations/createField.js';
export { orientField } from './operations/orientField.js';
export { preflightDataset } from './operations/preflightDataset.js';
export { importAggregation } from './operations/importAggregation.js';
export { analyzeConnectionAlternatives } from './operations/analyzeConnectionAlternatives.js';
export { matchConnectionFrames } from './operations/matchConnectionFrames.js';
export { evaluateExternalTargets } from './operations/evaluateExternalTargets.js';
