/** WaspJS — expected-error conversion for fallible Aggregation actions. */
import { failure, isExpectedError } from '../contracts/results.js';

/**
 * Run a fallible action and turn an expected model guard into a failure result.
 * Unexpected errors, including host callback errors, propagate unchanged.
 * @internal
 * @template T
 * @param {() => import('../types/index.js').WorkflowResult<T>} action Returns a result
 * @returns {import('../types/index.js').WorkflowResult<T>}
 */
export function attempt(action) {
  try {
    return action();
  } catch (error) {
    if (!isExpectedError(error)) throw error;
    return failure(error.code, error.message, error.path);
  }
}
