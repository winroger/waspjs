/** WaspJS — result vocabulary shared by model actions and checked workflows. */

const expectedErrors = new WeakSet();

/** A successful workflow; warnings may accompany a value. @internal */
export function success(value, diagnostics = []) {
  return { value, diagnostics };
}

/** An expected input/domain failure without a partial result. @internal */
export function failure(code, message, path = '') {
  return { value: null, diagnostics: [{ severity: 'error', code, path, message }] };
}

/**
 * A known model/transport guard, distinct from an unexpected programming error.
 * Thrown by constructors and unchecked readers for invalid prepared input.
 */
export class ModelError extends Error {
  /**
   * @param {string} message Human-readable explanation
   * @param {string} [code='invalid_model'] Machine-readable diagnostic code
   * @param {string} [path=''] Input-relative location; empty for the value as a whole
   */
  constructor(message, code = 'invalid_model', path = '') {
    super(message);
    this.name = 'ModelError';
    this.code = code;
    this.path = path;
    expectedErrors.add(this);
  }
}

/** Preserve typed model guards while identifying expected failures. @internal */
export function modelError(error, code = 'invalid_model', path = '') {
  error.code = code;
  error.path = path;
  expectedErrors.add(error);
  return error;
}

/** Only guards created by this library are converted into input diagnostics. @internal */
export function isExpectedError(error) {
  return expectedErrors.has(error);
}

/** Growth can stop normally with completed progress and an explanatory warning. @internal */
export function growthResult(requested, added, reason = null, message = '') {
  const completed = added === requested;
  return success(
    { requested, added, completed, reason: completed ? null : reason },
    reason === null ? [] : [{ severity: 'warning', code: reason, path: '', message }]
  );
}
