/** WaspJS — Part-name lookup and typed Attribute input boundaries. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { Aggregation, Attribute, Part, Rule, importAggregation } from '../index.js';
import { isExpectedError } from '../contracts/results.js';
import corpus from './fixtures/gh-rules-cases.json';
import minimal from './fixtures/minimal-part.json';
const clone = (value) => globalThis.structuredClone(value);
describe('Part-name dictionary membership', () => {
  it.each(['constructor', 'toString', 'hasOwnProperty'])(
    'treats absent %s as unknown, but supports an actual definition',
    (name) => {
      expect(new Aggregation('empty', [], [], 42).placeFirstPart(name)).toMatchObject({
        value: null,
        diagnostics: [{ code: 'unknown_part' }],
      });
      const parts = corpus.parts.map((p) => Part.fromData(clone(p)));
      const a = new Aggregation('lookup', parts, corpus.rules.map(Rule.fromData), 42);
      a.placeFirstPart('A');
      const before = a.toData();
      expect(a.placePartAtConnection(0, 0, name, 1)).toMatchObject({
        value: null,
        diagnostics: [{ code: 'unknown_part' }],
      });
      for (const query of [
        () => a.getValidPlacementsForPart(name),
        () => a.getValidPlacementsAtParent(name, 0),
        () => a.getValidPlacementsAtConnection(name, 0, 0),
      ])
        expect(query()).toEqual([]);
      expect(a.toData()).toEqual(before);
      const raw = clone(minimal);
      raw.name = name;
      const actual = Part.fromData(raw),
        real = new Aggregation('actual', [actual], [new Rule(name, 0, name, 0)], 42);
      expect(real.placeFirstPart(name).value.name).toBe(name);
      real.collisionCheck = false;
      expect(real.getValidPlacementsForPart(name)).toHaveLength(1);
      expect(real.placePartAtConnection(0, 0, name, 0).value.name).toBe(name);
      expect(
        importAggregation({ format: 'core', data: real.toData(false) }).value.getBaseParts()[0].name
      ).toBe(name);
    }
  );
});
describe('typed Attribute container guards', () => {
  const validValues = {
    Point: [0, 0, 0],
    Line: { from: [0, 0, 0], to: [1, 0, 0] },
    Plane: minimal.connections[0].plane,
    Mesh: minimal.geometry,
  };
  it.each(Object.entries(validValues))(
    'preserves valid %s metadata and static values',
    (type, payload) => {
      const record = { type, valid: true, value: clone(payload), vendor: { keep: ['value'] } };
      const values = [record];
      const attribute = new Attribute('valid', values, true).transform(
        new Matrix4().makeTranslation(2, 3, 4)
      );
      expect(attribute.values[0].vendor).toEqual(record.vendor);
      const staticValues = [{ type, valid: true, value: null, vendor: record.vendor }];
      expect(new Attribute('valid', staticValues, false).transform(new Matrix4()).values).toEqual(
        staticValues
      );
      expect(values[0]).toEqual(record);
    }
  );
  for (const type of ['Point', 'Line', 'Plane', 'Mesh']) {
    it.each([null, undefined, 7, [], {}])(
      `${type} payload %j is an expected failure when transformed`,
      (payload) => {
        const record = { type, valid: true, ...(payload === undefined ? {} : { value: payload }) };
        const attribute = {
          class_type: 'Attribute',
          name: 'bad',
          values: [record],
          transformable: true,
        };
        const model = Attribute.fromData(attribute);
        try {
          model.transform(new Matrix4());
          throw new Error('unguarded payload');
        } catch (error) {
          expect(isExpectedError(error)).toBe(true);
        }
        expect(model.toData()).toEqual(attribute);
      }
    );
  }
  it('keeps malformed imported typed values transportable but guards their later use', () => {
    for (const type of ['Line', 'Plane']) {
      const raw = clone(minimal);
      raw.attributes = [
        {
          class_type: 'Attribute',
          name: 'bad',
          values: [{ type, valid: true, value: null }],
          transformable: true,
        },
      ];
      const source = new Aggregation('imported', [Part.fromData(raw)], [], 42);
      const imported = importAggregation({ format: 'core', data: source.toData() });
      expect(imported.value).not.toBeNull();
      try {
        imported.value.parts.A.transform(new Matrix4());
        throw new Error('unguarded transform');
      } catch (error) {
        expect(isExpectedError(error)).toBe(true);
      }
    }
  });
});
