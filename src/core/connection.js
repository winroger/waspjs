/** WaspJS — Connection frames and rule-table assignment. GH counterpart: core/connection.py. */
import { ModelError } from '../contracts/results.js';
import { Plane } from './plane.js';
import { RuleIndex } from './ruleIndex.js';
import { integerFromData, readNested, splitRecord, copyExtra } from './transport/records.js';

/** Wire keys read by Connection.fromData; other keys are kept in `_extraData`. @internal */
export const KNOWN_KEYS = new Set(['plane', 'type', 'part', 'id']);

/** Connects a part via a plane and type descriptor. */
export class Connection {
  /**
   * Copy the frame and derive the flipped mating frame.
   * @param {Plane} plane
   * @param {string} type
   * @param {string} part Owning Part name
   * @param {number|null} id
   */
  constructor(plane, type, part, id) {
    this.plane = plane.copy();
    // Preserve X and reverse Y/Z, matching GH's Plane(origin, X, -Y). Copies are
    // exact and orthonormal frames are kept as supplied, so saved frames reload
    // bit-identically.
    this.flipPlane = new Plane(
      this.plane.origin,
      this.plane.xAxis,
      this.plane.zAxis.clone().negate()
    );

    this.type = type;
    this.part = part;
    this.id = id;

    /** @type {import('./rule.js').Rule[]} Rules that start at this connection */
    this.rulesTable = [];
    /** @type {number[]} Usable indices into rulesTable */
    this.activeRules = [];
    /** @internal @private Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * Read a connection frame. A null ID is kept; Part assigns sequential IDs anyway.
   * @param {import('../types/index.js').ConnectionData} data
   * @returns {Connection}
   * @throws {ModelError} The record, its plane, type or ID is malformed
   */
  static fromData(data) {
    const { known, extra } = splitRecord(data, KNOWN_KEYS, 'Connection');
    if (typeof known.type !== 'string')
      throw new ModelError('Expected a string type', 'invalid_type', 'type');
    const plane = readNested('plane', () => Plane.fromData(known.plane));
    const id = known.id == null ? null : integerFromData(known.id, 'id');
    const connection = new Connection(plane, known.type, known.part, id);
    connection._extraData = extra;
    return connection;
  }

  /**
   * Serialize the frame, type and owner; transient rule tables are excluded.
   * @returns {import('../types/index.js').ConnectionData}
   */
  toData() {
    return {
      ...copyExtra(this._extraData),
      plane: this.plane.toData(),
      type: this.type,
      part: this.part,
      id: this.id,
    };
  }

  /**
   * Return a new connection with a transformed independent frame.
   * Rule tables are empty on the result; this connection is unchanged.
   * @param {import('three').Matrix4} matrix
   * @returns {Connection}
   */
  transform(matrix) {
    return withPlane(this, this.plane.transform(matrix));
  }

  /**
   * Copy the frame and kept record keys; rule tables start empty.
   * @returns {Connection}
   */
  copy() {
    return withPlane(this, this.plane.copy());
  }

  /**
   * Match GH Connection.generate_rules_table: retain matching rules in order.
   * Rule.active is stored metadata here; activeRules holds usable table indices.
   * JS-specific: a RuleIndex gives the same table without scanning every rule.
   * @param {import('./rule.js').Rule[]|RuleIndex} rules
   * @returns {void}
   */
  generateRulesTable(rules) {
    this.rulesTable =
      rules instanceof RuleIndex
        ? [...rules.rulesFor(this.part, this.id)]
        : rules.filter((rule) => rule.partA === this.part && rule.connectionA === this.id);
    this.activeRules = this.rulesTable.map((_, index) => index);
  }
}

function withPlane(source, plane) {
  const connection = new Connection(plane, source.type, source.part, source.id);
  connection._extraData = copyExtra(source._extraData);
  return connection;
}
