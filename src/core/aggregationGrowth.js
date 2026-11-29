/** WaspJS — seeded random growth. GH counterpart: src/wasp/core/aggregation.py (aggregate_rnd). */
import { failure, growthResult, success } from '../contracts/results.js';
import { attempt } from './aggregationResults.js';

/** Codes that end a growth batch normally instead of failing it. */
const growthStops = new Set(['id_exhausted', 'no_available_part', 'no_valid_placement']);

/**
 * Placement failures after which random growth draws again: a collision, and a rule
 * whose Part or connection the base definitions lack, which is skipped like a missing
 * rule. GH-Wasp difference: GH aggregate_rnd raises on such a rule.
 */
const retriedPlacements = new Set(['collision', 'unknown_part', 'unknown_connection']);

/** Placement draws per Part before random growth gives up. */
const placementAttempts = 1000;

/**
 * Seeded random source shared by every random draw of one Aggregation.
 * @internal
 * @param {number|null} seed Unsigned 32-bit seed; null uses the current time
 * @returns {() => number} Uniform values in [0, 1)
 */
export function createRandom(seed) {
  let state = (seed ?? Date.now()) >>> 0;
  // mulberry32
  return function () {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draw one item; reads aggregation.randomFn at call time so it can be replaced. */
function randomChoice(aggregation, items) {
  return items[Math.floor(aggregation.randomFn() * items.length)];
}

/**
 * Register a random seed Part, honouring the active type filter; no collision check.
 * @internal
 * @param {Aggregation} aggregation
 * @returns {import('../types/index.js').WorkflowResult<Part>}
 */
export function addFirstRandomPart(aggregation) {
  return attempt(() => {
    if (!aggregation._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
    const names = Object.keys(aggregation.parts).filter(
      (name) => !aggregation.activePartTypes || aggregation.activePartTypes.has(name)
    );
    if (!names.length)
      return failure('no_available_part', 'No Part type is available for random seeding');
    const name = randomChoice(aggregation, names);
    return success(aggregation._registerPart(aggregation.parts[name].copy()));
  });
}

/**
 * Try one random placement, or seed an empty aggregation.
 * @internal
 * @param {Aggregation} aggregation
 * @returns {import('../types/index.js').WorkflowResult<Part>}
 */
export function addRandomPart(aggregation) {
  return attempt(() => {
    if (!aggregation._canAllocateId()) return failure('id_exhausted', 'Part ID range exhausted');
    const parts = aggregation.aggregatedParts;
    if (!parts.length) return aggregation.addFirstPartToAggregation();
    for (let attemptIndex = 0; attemptIndex < placementAttempts; attemptIndex++) {
      const parent = parts[Math.floor(aggregation.randomFn() * parts.length)];
      if (!parent.activeConnections.length) continue;
      const connectionId = randomChoice(aggregation, parent.activeConnections);
      const connection = parent.connections[connectionId];
      if (!connection.activeRules.length) continue;
      const rule = connection.rulesTable[randomChoice(aggregation, connection.activeRules)];
      if (!rule || (aggregation.activePartTypes && !aggregation.activePartTypes.has(rule.partB)))
        continue;
      const placed = aggregation.placePartAtConnection(
        parent.id,
        connectionId,
        rule.partB,
        rule.connectionB
      );
      if (placed.value !== null || !retriedPlacements.has(placed.diagnostics[0].code))
        return placed;
    }
    return failure('no_valid_placement', `No valid rule found after ${placementAttempts} attempts`);
  });
}

/**
 * Add up to count random Parts; stops early with a warning when growth is blocked.
 * @internal
 * @param {Aggregation} aggregation
 * @param {number} count
 * @returns {import('../types/index.js').WorkflowResult<import('../types/index.js').GrowthProgress>}
 */
export function growRandom(aggregation, count) {
  if (!Number.isSafeInteger(count) || count < 0)
    return failure('invalid_count', 'Growth count must be a nonnegative safe integer', 'count');
  // Only library code runs between the placements of a batch, so the rules array is
  // checked against its index once instead of once per placed Part.
  const outerBatch = aggregation._batchRuleIndex;
  aggregation._batchRuleIndex = { rules: aggregation.rules, index: aggregation.ruleIndex };
  try {
    let added = 0;
    while (added < count) {
      const result = aggregation.addPartToAggregation();
      if (result.value === null) {
        const [diagnostic] = result.diagnostics;
        if (added === 0 && !growthStops.has(diagnostic.code)) return result;
        return growthResult(count, added, diagnostic.code, diagnostic.message);
      }
      added++;
    }
    return growthResult(count, added);
  } finally {
    aggregation._batchRuleIndex = outerBatch;
  }
}

/** @import { Aggregation } from './aggregation.js' */

/** @import { Part } from './part.js' */
