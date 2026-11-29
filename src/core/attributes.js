/** WaspJS — named typed values attached to a Part. GH counterpart: core/attributes.py. */
import { ModelError } from '../contracts/results.js';
import { transformAttributeValue } from './geometry/attributeValues.js';
import { splitRecord } from './transport/records.js';

/**
 * Wire keys read by Attribute.fromData. class_type stays with the kept keys, so a
 * SmartAttribute discriminator and its connections/conn_mask are written back. @internal
 */
export const KNOWN_KEYS = new Set(['name', 'values', 'transformable']);

/** Record classes Attribute.fromData accepts; SmartAttribute is kept as data only. */
const ATTRIBUTE_CLASSES = ['Attribute', 'SmartAttribute'];

/**
 * Stores named typed values and whether they follow a Part's placement.
 * Values are typed GH JSON records rather than Rhino runtime objects.
 * Compatibility limitation: a SmartAttribute record loads as an Attribute; its
 * connections and conn_mask are kept unchanged and are not evaluated or placed,
 * as GH SmartAttribute.transform also leaves them. InternalTransform is unsupported.
 */
export class Attribute {
  /**
   * Copy the values. GH-Wasp difference: typed RhinoCommonObject values are
   * omitted, so untransformed native payloads never follow a moved Part.
   * @param {string} name
   * @param {import('../types/index.js').AttributeValueData[]} values Typed JSON records
   * @param {boolean} transformable
   * @throws {ModelError} values is not an array or transformable is not a boolean
   */
  constructor(name, values, transformable) {
    if (!Array.isArray(values) || typeof transformable !== 'boolean') {
      throw new ModelError(
        'Attribute requires an array of values and a boolean transformable flag',
        'invalid_attribute'
      );
    }
    this.name = name;
    this.values = globalThis.structuredClone(
      values.filter((value) => value?.type !== 'RhinoCommonObject')
    );
    this.transformable = transformable;
    /** @internal Unknown record keys, written back unchanged. */
    this._extraData = {};
  }

  /**
   * @param {import('../types/index.js').AttributeData} data
   * @returns {Attribute}
   * GH-Wasp difference: a record without class_type loads as an Attribute and is
   * written back with class_type "Attribute"; GH from_data requires the marker.
   * @throws {ModelError} The record names another class, or its values or
   *   transformable flag is malformed
   */
  static fromData(data) {
    const { known, extra } = splitRecord(data, KNOWN_KEYS, 'Attribute');
    if (extra.class_type !== undefined && !ATTRIBUTE_CLASSES.includes(extra.class_type)) {
      throw new ModelError(
        `Unsupported attribute class: ${extra.class_type}`,
        'invalid_attribute',
        'class_type'
      );
    }
    // The constructor checks values and the flag first, so a record that is not an
    // Attribute at all is reported at the record rather than at its name.
    const attribute = new Attribute(known.name, known.values, known.transformable);
    if (typeof known.name !== 'string')
      throw new ModelError('Attribute requires a string name', 'invalid_attribute', 'name');
    attribute._extraData = extra;
    return attribute;
  }

  /** @returns {import('../types/index.js').AttributeData} Independent transport snapshot */
  toData() {
    return {
      class_type: 'Attribute',
      ...globalThis.structuredClone(this._extraData),
      name: this.name,
      values: globalThis.structuredClone(this.values),
      transformable: this.transformable,
    };
  }

  /**
   * Return a transformed copy; supported geometry is Point, Line, Plane, Mesh.
   * Static attributes and kept SmartAttribute connection frames are copied unchanged.
   * @param {import('three').Matrix4} matrix Positive rigid placement in model units
   * @returns {Attribute}
   * @throws {ModelError} A transformable value or the matrix is outside the supported contract
   */
  transform(matrix) {
    if (!this.transformable) return this.copy();
    return withValues(
      this,
      this.values.map((value) => transformAttributeValue(value, matrix))
    );
  }

  /**
   * GH-Wasp difference: static JSON values are independent too; GH aliases them.
   * Opaque payloads are copied without claiming geometry support.
   * @returns {Attribute}
   */
  copy() {
    return withValues(this, this.values);
  }
}

function withValues(source, values) {
  const attribute = new Attribute(source.name, values, source.transformable);
  attribute._extraData = globalThis.structuredClone(source._extraData);
  return attribute;
}
