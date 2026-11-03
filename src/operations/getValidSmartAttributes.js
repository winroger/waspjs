/**
 * WaspJS — SmartAttribute validity operation.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Get Valid Smart Attributes.py::main.
 * Uses the core's geometric query; Grasshopper UI and DataTree are omitted.
 */
import { SmartAttribute } from '../core/attributes.js';
import { validateSmartAttributeQuery } from '../validation/queries.js';
import { hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Return valid typed value groups per placed Part, in requested-name order.
 * The first SmartAttribute with a matching name wins, even if invalid; duplicate
 * requested names produce duplicate groups. Missing/invalid matches add no group.
 * 1 requires a geometrically free slot, -1 a blocked slot, 0 ignores the slot.
 * Stored attribute Connection.id refers to the free Part connection INDEX, as GH.
 * @param {import('../core/aggregation.js').Aggregation} aggregation
 * @param {string[]} ids Attribute names, not numeric connection IDs
 * @param {number} [tolerance=0.002] Strict surface-distance threshold in model units
 * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').AttributeValueData[][][]>} Checked result; expected failures return null with diagnostics.
 */
export function getValidSmartAttributes(aggregation, ids, tolerance = 0.002) {
  const diagnostics = validateSmartAttributeQuery(aggregation, ids, tolerance);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const value = aggregation.aggregatedParts.map((part) => {
      const free = aggregation.checkBlockedConnections(part, false, null, tolerance);
      const values = [];
      for (const id of ids) {
        const data = part.attributes.find(
          (attribute) => attribute?.class_type === 'SmartAttribute' && attribute.name === id
        );
        if (!data) continue;
        const attribute = SmartAttribute.fromData(data);
        if (
          attribute.connectionMask.every(
            (mask, i) => mask === 0 || free.includes(attribute.connections[i].id) === (mask === 1)
          )
        ) {
          values.push(globalThis.structuredClone(attribute.values));
        }
      }
      return values;
    });
    return { value, diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
