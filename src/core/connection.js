/**
 * WaspJS — Connection class and rule-table assignment.
 * Upstream module: src/wasp/core/connection.py
 */
import { Plane } from './plane.js';

/**
 * Connects a part via a plane and type descriptor.
 */
export class Connection {
  /**
   * @param {Plane} plane
   * @param {string} type
   * @param {string} part
   * @param {number} id
   */
  constructor(plane, type, part, id) {
    this.plane = plane.clone();
    const tempPlane = this.plane.clone();
    // Preserve X and reverse Y/Z, matching GH's Plane(origin, X, -Y).
    this.flipPlane = new Plane(
      tempPlane.origin,
      tempPlane.xAxis,
      tempPlane.zAxis.clone().multiplyScalar(-1)
    );

    this.type = type;
    this.part = part;
    this.id = id;

    this.rulesTable = [];
    this.activeRules = [];
  }

  /**
   * Read a connection frame and parse its ID as an integer.
   * @param {import('../types/index.js').ConnectionData} data
   * @returns {Connection}
   */
  static fromData(data) {
    let cPln = Plane.fromData(data['plane']);
    return new Connection(cPln, data['type'], data['part'], parseInt(data['id']));
  }

  /**
   * Serialize the frame, type and owner; transient rule tables are excluded.
   * @returns {import('../types/index.js').ConnectionData}
   */
  toData() {
    return {
      plane: this.plane.toData(),
      type: this.type,
      part: this.part,
      id: this.id,
    };
  }

  /**
   * Return a new connection with a transformed independent frame.
   * Rule tables are reset on the result; this connection is unchanged.
   * @param {import('three').Matrix4} trans
   * @returns {Connection}
   */
  transform(trans) {
    let newPlane = this.plane.applyMatrix4onPlane(trans);
    return new Connection(newPlane, this.type, this.part, this.id);
  }

  /**
   * Copy both frames via construction; rule tables start empty.
   * @returns {Connection}
   */
  copy() {
    let plnCopy = this.plane.clone();
    return new Connection(plnCopy, this.type, this.part, this.id);
  }

  /**
   * Match GH Connection.generate_rules_table: retain matching rules in order.
   * Rule.active is stored metadata here; active_rules holds usable table indices.
   * @param {import('./rule.js').Rule[]} rules
   * @returns {void}
   */
  generateRulesTable(rules) {
    let count = 0;
    this.rulesTable = [];
    this.activeRules = [];

    rules.forEach((rule) => {
      if (rule.partA === this.part && rule.connectionA === this.id) {
        this.rulesTable.push(rule);
        this.activeRules.push(count);
        count += 1;
      }
    });
  }
}
