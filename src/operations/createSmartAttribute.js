/** WaspJS — checked SmartAttribute creation. GH component: Wasp_Smart Attribute.py. */
import { SmartAttribute } from '../core/attributes.js';
import { validateAttributeCreation } from '../validation/attributes.js';
import { validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Create independent values/connection records and one mask per assigned Part slot.
 * Mask 1 requires free, -1 blocked, 0 ignores; empty conditions produce a warning.
 * @param {{name: string, values: object[], transformable?: boolean|null, connections?: import('../core/connection.js').Connection[], connMask?: number[]}} options
 * @returns {{value: SmartAttribute|null, diagnostics: object[]}}
 */
export function createSmartAttribute(options) {
  const diagnostics = [];
  if (
    !validateOptions(
      options,
      ['name', 'values', 'transformable', 'connections', 'connMask'],
      diagnostics
    )
  )
    return { value: null, diagnostics };
  const { name, values, transformable = false, connections = [], connMask = [] } = options;
  diagnostics.push(
    ...validateAttributeCreation(
      { name, values, transformable: transformable ?? false, connections, connMask },
      true
    )
  );
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    return {
      value: new SmartAttribute(name, values, transformable ?? false, connections, connMask),
      diagnostics,
    };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
