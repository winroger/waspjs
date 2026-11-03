/** WaspJS — PartCatalog component input validation; mutable stock remains model behavior. */
import { issue } from './common.js';

/** @internal Preserve the existing positional Operation's throwing contract. */
export function validateCatalogCreation(parts, amounts, limited, adaptive) {
  const diagnostics = [];
  if (!Array.isArray(parts) || !parts.length || !Array.isArray(amounts) || !amounts.length) {
    issue(diagnostics, 'missing_catalog_input', '', 'Provide Parts and amounts for the catalog');
    return diagnostics;
  }
  if (
    Array.from(parts).some((p) => typeof p?.name !== 'string' || !p.name.length) ||
    new Set(parts.map((p) => p.name)).size !== parts.length ||
    (amounts.length !== 1 && amounts.length !== parts.length)
  )
    issue(diagnostics, 'invalid_catalog_names', 'parts', 'Invalid PartCatalog names or amounts');
  if (
    typeof limited !== 'boolean' ||
    typeof adaptive !== 'boolean' ||
    Array.from(amounts).some(
      (n) => !Number.isFinite(n) || n < 0 || (limited && !Number.isSafeInteger(n))
    )
  ) {
    issue(diagnostics, 'invalid_catalog_stock', 'amounts', 'Invalid PartCatalog stock or flags');
  }
  const total = Array.from(amounts).every(Number.isFinite)
    ? amounts.length === 1
      ? amounts[0] * parts.length
      : amounts.reduce((a, b) => a + b, 0)
    : NaN;
  if (!Number.isFinite(total) || (limited && !Number.isSafeInteger(total)))
    issue(diagnostics, 'invalid_catalog_total', 'amounts', 'Invalid PartCatalog total');
  return diagnostics;
}
