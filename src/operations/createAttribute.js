/** WaspJS — checked Attribute creation. GH component: Wasp_Attribute.py. */
import { Attribute } from '../core/attributes.js';
import { validateAttributeCreation } from '../validation/attributes.js';
import { validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Create independent supported typed/static values; null transformable defaults false.
 * Raw native values are rejected, not omitted. Coordinates use unchanged model units.
 * @param {{name: string, values: object[], transformable?: boolean|null}} options
 * @returns {{value: Attribute|null, diagnostics: object[]}}
 */
export function createAttribute(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['name', 'values', 'transformable'], diagnostics))
    return { value: null, diagnostics };
  const { name, values, transformable = false } = options;
  diagnostics.push(
    ...validateAttributeCreation({ name, values, transformable: transformable ?? false })
  );
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    return { value: new Attribute(name, values, transformable ?? false), diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
