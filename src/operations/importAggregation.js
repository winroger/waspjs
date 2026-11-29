/** WaspJS — checked Full/Light and placement-record import with diagnostics; no file I/O or repair. */
import { isExpectedError } from '../contracts/results.js';
import { Aggregation } from '../core/aggregation.js';
import { validateAggregationData } from '../validation/imports.js';
import { hasErrors, issue, validateOptions } from '../validation/common.js';

/**
 * Import parsed JSON with contextual diagnostics, then reconstruct it with
 * Aggregation.fromData. The data is first checked by validateAggregationData; the
 * reader runs only when that reports no error. The returned value is an ordinary
 * Aggregation; the input data stays unchanged. Format 'core' means Full/Light data.
 * Native values and unknown keys that the readers drop produce warnings.
 * Compatibility limitation: nonempty field, catalog and global_constraints records and
 * a nonzero mode are kept and written back unchanged, with a feature_not_supported
 * warning; compact Save/Load data returns an unsupported_format error. A failure that
 * only reconstruction finds, such as a singular base pose, returns import_failed.
 * Format 'placement' reads a placement record (toPlacementData) against
 * `definitions` with Aggregation.fromPlacementData; its ModelError codes, such as
 * definition_mismatch or missing_base, become error diagnostics. For every format,
 * option errors such as an unsupported key return value null without reading.
 * @param {object} options
 * @param {'core'|'placement'} options.format Required explicit selector
 * @param {unknown} options.data Parsed finite JSON record
 * @param {Aggregation} [options.definitions] Required for 'placement'; not allowed for 'core'
 * @returns {import('../types/index.js').WorkflowResult<Aggregation>}
 */
export function importAggregation(options) {
  const diagnostics = [];
  if (!validateOptions(options, ['format', 'data', 'definitions'], diagnostics))
    return { value: null, diagnostics };
  const { format, data, definitions } = options;
  if (format === 'placement') return importPlacement(data, definitions, diagnostics);
  if (format === 'compact')
    issue(
      diagnostics,
      'unsupported_format',
      'format',
      'Compact Save/Load data is not supported; export Full or Light data instead'
    );
  else if (format !== 'core')
    issue(diagnostics, 'invalid_format', 'format', 'Choose core (Full/Light) or placement');
  else if (definitions !== undefined)
    issue(
      diagnostics,
      'unsupported_option',
      'definitions',
      'Only placement records use definitions'
    );
  else {
    // One by one: large data can report more diagnostics than a call takes arguments.
    for (const diagnostic of validateAggregationData(data)) diagnostics.push(diagnostic);
  }
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  return attemptRead(() => Aggregation.fromData(data), 'import_failed', diagnostics);
}

function importPlacement(data, definitions, diagnostics) {
  if (!(definitions instanceof Aggregation))
    issue(
      diagnostics,
      'missing_definitions',
      'definitions',
      'A placement record needs the definitions Aggregation it was saved against'
    );
  // Option errors, such as an unsupported key, prevent the read.
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  return attemptRead(() => Aggregation.fromPlacementData(data, definitions), null, diagnostics);
}

/** Run a reader; an expected ModelError becomes one error diagnostic under `data`. */
function attemptRead(read, code, diagnostics) {
  try {
    return { value: read(), diagnostics };
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    const path = !error.path ? 'data' : `data.${error.path}`;
    issue(diagnostics, code ?? error.code, path, error.message);
    return { value: null, diagnostics };
  }
}
