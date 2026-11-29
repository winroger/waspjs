/** WaspJS — shared diagnostics, JSON and options checks for checked workflows; JS-specific. */

/**
 * Append one diagnostic.
 * @internal
 * @param {object[]} diagnostics
 * @param {string} code
 * @param {string} path Input location
 * @param {string} message
 * @param {'error'|'warning'} [severity='error']
 */
export function issue(diagnostics, code, path, message, severity = 'error') {
  diagnostics.push({ severity, code, path, message });
}

/**
 * Diagnose values JSON cannot preserve. Recursion tracks ancestors, so shared
 * references are accepted and cycles are not.
 * @internal
 * @param {unknown} value
 * @param {string} path
 * @param {object[]} diagnostics
 * @param {Set<object>} [ancestors]
 */
export function validateJson(value, path, diagnostics, ancestors = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return;
  if (
    typeof value !== 'object' ||
    ancestors.has(value) ||
    (!Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    issue(
      diagnostics,
      'invalid_json',
      path,
      'Expected finite JSON data without cycles or runtime objects'
    );
    return;
  }
  ancestors.add(value);
  // Entries alone would miss sparse array elements, which JSON would replace with null.
  const entries = Array.isArray(value)
    ? Array.from({ length: value.length }, (_, index) => [index, value[index]])
    : Object.entries(value);
  for (const [key, child] of entries)
    validateJson(child, `${path}[${JSON.stringify(key)}]`, diagnostics, ancestors);
  ancestors.delete(value);
}

/**
 * Whether any diagnostic is an error; warnings do not prevent a value.
 * @internal
 * @param {Array<{severity: string}>} diagnostics
 * @returns {boolean}
 */
export function hasErrors(diagnostics) {
  return diagnostics.some((item) => item.severity === 'error');
}

/**
 * Check that options is a plain object with only allowed keys, before callers read it.
 * @internal
 * @param {unknown} options
 * @param {string[]} allowed
 * @param {object[]} diagnostics
 * @returns {boolean} False when options is not an object
 */
export function validateOptions(options, allowed, diagnostics) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    issue(diagnostics, 'invalid_options', '', 'Provide an options object');
    return false;
  }
  for (const key of Object.keys(options)) {
    if (!allowed.includes(key)) issue(diagnostics, 'unsupported_option', key, 'Unsupported option');
  }
  return true;
}
