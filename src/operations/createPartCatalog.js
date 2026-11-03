/**
 * WaspJS — PartCatalog creation operation.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Parts Catalog.py::main.
 * Broadcast a single amount and apply component defaults without Grasshopper UI.
 */
import { PartCatalog } from '../core/partCatalog.js';
import { validateCatalogCreation } from '../validation/catalogs.js';
import { hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Create a PartCatalog using GH component defaults and single-amount broadcast.
 * @param {import('../core/part.js').Part[]} parts
 * @param {number[]} amounts One for all types, or one per Part
 * @param {boolean|null} [limited=false] Component default differs from core class
 * @param {boolean|null} [adaptive=false]
 * @returns {import('../types/index.js').WorkflowResult<import('../core/partCatalog.js').PartCatalog>} Checked result; expected failures return null with diagnostics.
 */
export function createPartCatalog(parts, amounts, limited = false, adaptive = false) {
  limited ??= false;
  adaptive ??= false;
  const diagnostics = validateCatalogCreation(parts, amounts, limited, adaptive);
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  const counts = amounts.length === 1 ? parts.map(() => amounts[0]) : amounts;
  try {
    return {
      value: new PartCatalog(
        parts.map((part) => part.name),
        counts,
        limited,
        adaptive
      ),
      diagnostics,
    };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
