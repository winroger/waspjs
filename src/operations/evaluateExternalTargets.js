/** WaspJS — transient external-target compatibility/geometry workflow; no stored anchor model. */
import { planeToPlane } from '../core/geometry/transforms.js';
import { placementBlocked } from '../core/geometry/placementCollision.js';
import { supportedMode } from '../core/aggregationMode.js';
import { ModelError } from '../contracts/results.js';
import { validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';
import { validateExternalTargets } from '../validation/externalTargets.js';

/** Evaluate owned placement candidates against external frames and supplied obstacle Parts.
 * Policy receives independent frame/owner snapshots and must explicitly return a boolean.
 * No stock or assembly is owned here: a later Aggregation edit rechecks commit-time state.
 * @param {{part: import('../core/part.js').Part, units:string, targets:object[], compatibility:function,
 * obstacles?:object[], mode?:0|1}} options
 * @returns {{value: object[]|null, diagnostics: object[]}}
 */
export function evaluateExternalTargets(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['part', 'units', 'targets', 'compatibility', 'obstacles', 'mode'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  validateExternalTargets(options, diagnostics);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const mode = supportedMode(options.mode ?? 0),
      result = [];
    const obstacles = (options.obstacles ?? []).map((item) => item.part);
    for (const target of options.targets)
      for (const source of options.part.connections) {
        const allowed = options.compatibility(
          {
            partName: options.part.name,
            connectionId: source.id,
            type: source.type,
            plane: source.plane.clone(),
          },
          {
            owner: { ...target.owner },
            connectionId: target.connectionId,
            type: target.type,
            plane: target.plane.clone(),
          }
        );
        if (typeof allowed !== 'boolean')
          throw new ModelError('Compatibility policy must return a boolean', 'invalid_policy');
        if (!allowed) continue;
        const delta = planeToPlane(source.flipPlane, target.plane);
        const part = options.part.transform(delta);
        result.push({
          owner: { ...target.owner },
          targetConnectionId: target.connectionId,
          sourceConnectionId: source.id,
          transform: part.transformation.clone(),
          transformedPart: part,
          geometryChecked: true,
          blocked: placementBlocked(part, obstacles, mode),
        });
      }
    return { value: result, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
