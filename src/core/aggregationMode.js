/** WaspJS — supported aggregation mode policy; JS-specific bounded runtime guard. */
import { ModelError } from '../contracts/results.js';

/** JS-specific guard for the measured mode/AdvancedPart subset. @internal */
export function supportedMode(mode = 0) {
  const value = Number(mode);
  if (value !== 0 && value !== 1)
    throw new ModelError('Only aggregation modes 0 and 1 are implemented', 'unsupported_mode');
  return value;
}
