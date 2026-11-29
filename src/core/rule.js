/** WaspJS — directed Rule records. GH counterpart: core/rules.py. */
import { ModelError } from '../contracts/results.js';
import { integerFromData, splitRecord, copyExtra } from './transport/records.js';

/** Wire keys read by Rule.fromData; other keys are kept in `_extraData`. @internal */
export const KNOWN_KEYS = new Set(['part1', 'conn1', 'part2', 'conn2', 'active']);

/** Represents a connection rule between two parts and their connection indices. */
export class Rule {
  /**
   * @param {string} partA
   * @param {number} connectionA
   * @param {string} partB
   * @param {number} connectionB
   * @param {boolean} [active=true] Stored rule flag, as in GH-Wasp
   */
  constructor(partA, connectionA, partB, connectionB, active = true) {
    this.partA = partA;
    this.connectionA = connectionA;
    this.partB = partB;
    this.connectionB = connectionB;
    this.active = active;
    /** @internal @private Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Build a rule from serialized data; null/omitted active defaults to true.
   * GH-Wasp difference: the pinned GH reader duplicates part1/conn1 at both ends;
   * this reader keeps the second endpoint. It also keeps the checked-import default
   * for null/omitted active flags.
   * @param {import('../types/index.js').RuleData} data
   * @returns {Rule}
   * @throws {ModelError} A part name, connection index or active flag is malformed
   */
  static fromData(data) {
    const { known, extra } = splitRecord(data, KNOWN_KEYS, 'Rule');
    for (const key of ['part1', 'part2']) {
      if (typeof known[key] !== 'string') {
        throw new ModelError(`Expected a string ${key}`, 'invalid_rule', key);
      }
    }
    if (known.active != null && typeof known.active !== 'boolean') {
      throw new ModelError('Expected a boolean active flag', 'invalid_active', 'active');
    }
    const rule = new Rule(
      known.part1,
      integerFromData(known.conn1, 'conn1'),
      known.part2,
      integerFromData(known.conn2, 'conn2'),
      known.active ?? true
    );
    rule._extraData = extra;
    return rule;
  }

  /**
   * Serialize the rule.
   * @returns {import('../types/index.js').RuleData}
   */
  toData() {
    return {
      ...copyExtra(this._extraData),
      part1: this.partA,
      conn1: this.connectionA,
      part2: this.partB,
      conn2: this.connectionB,
      active: this.active,
    };
  }
}
