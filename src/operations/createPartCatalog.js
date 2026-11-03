/**
 * WaspJS — PartCatalog creation operation.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Parts Catalog.py::main.
 * Broadcast a single amount and apply component defaults without Grasshopper UI.
 */
import { PartCatalog } from '../core/part.js';
import { validateCatalogCreation } from '../validation/catalogs.js';
import { throwInputErrors } from '../validation/common.js';

/**
 * Create a PartCatalog using GH component defaults and single-amount broadcast.
 * @param {import('../core/part.js').Part[]} parts
 * @param {number[]} amounts One for all types, or one per Part
 * @param {boolean|null} [limited=false] Component default differs from core class
 * @param {boolean|null} [adaptive=false]
 * @returns {PartCatalog}
 * @throws {Error} Inputs or catalog counts/weights are invalid
 */
export function createPartCatalog(parts, amounts, limited = false, adaptive = false) {
    limited ??= false;
    adaptive ??= false;
    throwInputErrors(validateCatalogCreation(parts, amounts, limited, adaptive));
    const counts = amounts.length === 1 ? parts.map(() => amounts[0]) : amounts;
    return new PartCatalog(parts.map(part => part.name), counts, limited ?? false, adaptive ?? false);
}
