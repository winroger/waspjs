/** WaspJS — review follow-ups for ordered Fields and checked input boundaries. */
import { describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import {
  Aggregation,
  Attribute,
  Field,
  Part,
  PartCatalog,
  Rule,
  createAttribute,
  createSmartAttribute,
  createPart,
  createAdvancedPart,
  importAggregation,
  loadAggregation,
} from '../index.js';
import { isExpectedError } from '../contracts/results.js';
import fieldReference from './fixtures/gh-field-reference.json';
import reference from './fixtures/gh-aggregation-reference.json';
import corpus from './fixtures/gh-rules-cases.json';
import minimal from './fixtures/minimal-part.json';
const clone = (value) => globalThis.structuredClone(value);
describe('configured Field order', () => {
  it.each([
    ['10', '2'],
    ['last', '2', '10'],
    ['left', 'right'],
  ])('preserves %j and default/explicit selection through reload', (...names) => {
    const fields = names.map((name, i) => {
      const f = Field.fromData(clone(fieldReference.growth.field)).transform(
        new Matrix4().makeTranslation(100 * i, 0, 0)
      );
      f.name = name;
      return f;
    });
    for (const explicit of [false, true]) {
      const base = Part.fromData(clone(fieldReference.growth.base));
      if (explicit) base.field = names.at(-1);
      const a = new Aggregation(
        'ordered',
        [base],
        fieldReference.growth.rules.map(Rule.fromData),
        42,
        0,
        null,
        fields
      );
      const target = fields[explicit ? fields.length - 1 : 0].returnHighestPt().origin;
      for (const full of [true, false]) {
        const loaded = importAggregation({ format: 'core', data: a.toData(full) }).value;
        expect(loaded.getFields().map((f) => f.name)).toEqual(names);
        expect(loaded.toData().field.map((f) => f.name)).toEqual(names);
        expect(loaded.aggregateField(1).value.completed).toBe(true);
        expect(loaded.getParts()[0].center.distanceTo(target)).toBeLessThan(1e-5);
        loaded.getFields()[0].setValues(
          loaded
            .getFields()[0]
            .returnValuesList()
            .map((v) => -v)
        );
        loaded.aggregateField(1);
        expect(loaded._fieldRevisions).toEqual(loaded.getFields().map((f) => f.revision));
      }
      expect(base.field).toBe(explicit ? names.at(-1) : null);
    }
  });
});
describe('compact child-list diagnostics', () => {
  it.each([-7, 70, '42-beam'])(
    'keeps valid numeric/textual child ID %j and validates relationships',
    (childId) => {
      const parts = corpus.parts.map((raw) => Part.fromData(clone(raw))),
        rules = corpus.rules.map(Rule.fromData);
      const a = new Aggregation('child IDs', parts, rules, 42);
      a.placeFirstPart('A');
      a.placePartAtConnection(0, 0, 'B', 1);
      const data = a.toFileData();
      data.parts[childId] = data.parts[1];
      delete data.parts[1];
      data.parts[0].children = [childId];
      const loaded = loadAggregation(data, parts, rules);
      expect(loaded.diagnostics).toEqual([]);
      expect(loaded.value.getParts().find((p) => p.id === 0).children).toEqual([childId]);
      for (const children of [[childId, childId], [999], []]) {
        const invalid = clone(data);
        invalid.parts[0].children = children;
        const before = clone(invalid);
        const result = loadAggregation(invalid, parts, rules);
        expect(result.value).toBeNull();
        expect(result.diagnostics.some((d) => d.severity === 'error')).toBe(true);
        expect(invalid).toEqual(before);
      }
    }
  );
  it('propagates a programming failure from compact reconstruction', () => {
    const parts = reference.full.parts.map((raw) => Part.fromData(clone(raw)));
    const bug = new Error('unexpected transform failure');
    const spies = parts.map((part) =>
      vi.spyOn(part, 'transform').mockImplementation(() => {
        throw bug;
      })
    );
    try {
      expect(() =>
        loadAggregation(clone(reference.compact), parts, reference.full.rules.map(Rule.fromData))
      ).toThrow(bug);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it.each(['bad', 7, false, {}, [null], [''], [false], [1.5], [2 ** 53], ['9007199254740993']])(
    'diagnoses %j without touching external models',
    (children) => {
      const data = clone(reference.compact),
        id = Object.keys(data.parts)[0];
      data.parts[id].children = children;
      const parts = reference.full.parts.map((p) => Part.fromData(clone(p))),
        rules = reference.full.rules.map(Rule.fromData);
      const before = clone(data),
        basesBefore = parts.map((p) => p.toData());
      for (const run of [
        () => loadAggregation(data, parts, rules),
        () => importAggregation({ format: 'compact', data, baseParts: parts, rules }),
      ]) {
        const result = run();
        expect(result.value).toBeNull();
        expect(result.diagnostics).toContainEqual(
          expect.objectContaining({
            severity: 'error',
            path: expect.stringContaining(`data.parts["${id}"].children`),
          })
        );
      }
      expect(data).toEqual(before);
      expect(parts.map((p) => p.toData())).toEqual(basesBefore);
    }
  );
  it.each(['omitted', null, []])('keeps empty-root child default %j', (children) => {
    const base = Part.fromData(clone(minimal)),
      a = new Aggregation('empty children', [base], [], 42);
    a.placeFirstPart('A');
    const data = a.toFileData();
    if (children === 'omitted') delete data.parts[0].children;
    else data.parts[0].children = children;
    expect(loadAggregation(data, [base], []).value.getParts()[0].children).toEqual([]);
  });
});
describe('Part-name dictionary membership', () => {
  it('skips an unknown inherited-name rule when preparing Field candidates', () => {
    const base = Part.fromData(clone(fieldReference.growth.base));
    const a = new Aggregation(
      'unknown candidate',
      [base],
      [new Rule(base.name, 0, 'constructor', 0)],
      42,
      0,
      null,
      [Field.fromData(clone(fieldReference.growth.field))]
    );
    expect(a.aggregateField(2)).toMatchObject({
      value: { added: 1, completed: false, reason: 'no_valid_placement' },
    });
  });
  it.each(['constructor', 'toString', 'hasOwnProperty'])(
    'treats absent %s as unknown, but supports an actual definition',
    (name) => {
      expect(new Aggregation('empty', [], [], 42).placeFirstPart(name)).toMatchObject({
        value: null,
        diagnostics: [{ code: 'unknown_part' }],
      });
      const parts = corpus.parts.map((p) => Part.fromData(clone(p)));
      const a = new Aggregation(
        'lookup',
        parts,
        corpus.rules.map(Rule.fromData),
        42,
        0,
        new PartCatalog(
          parts.map((p) => p.name),
          parts.map(() => 4)
        )
      );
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
      const options = { name: 'valid', values: [record], transformable: true };
      const part = Part.fromData(clone(minimal));
      for (const run of [
        () => createAttribute(options),
        () => createSmartAttribute({ ...options, connections: part.connections, connMask: [0] }),
        () =>
          createPart({
            name: 'Valid',
            geometry: part.geo,
            collider: part.collider,
            attributes: [{ class_type: 'Attribute', ...options }],
          }),
        () =>
          createAdvancedPart({
            name: 'Valid',
            geometry: part.geo,
            collider: part.collider,
            attributes: [{ class_type: 'Attribute', ...options }],
          }),
      ]) {
        expect(run().value).not.toBeNull();
      }
      const attribute = createAttribute(options).value.transform(
        new Matrix4().makeTranslation(2, 3, 4)
      );
      expect(attribute.values[0].vendor).toEqual(record.vendor);
      const staticOptions = {
        ...options,
        transformable: false,
        values: [{ type, valid: true, value: null, vendor: record.vendor }],
      };
      expect(createAttribute(staticOptions).value.transform(new Matrix4()).values).toEqual(
        staticOptions.values
      );
      expect(options.values[0]).toEqual(record);
    }
  );
  it.each([
    ['Point', [0, null, 0]],
    ['Line', { from: null, to: [0, 0, 0] }],
    ['Line', { from: [0, 0, 0] }],
    ['Plane', { origin: [0, 0, 0], xaxis: null }],
    ['Mesh', { vertices: null, faces: [] }],
    ['Mesh', { vertices: [[0, null, 0]], faces: [] }],
  ])('diagnoses malformed nested %s data', (type, payload) => {
    expect(
      createAttribute({
        name: 'invalid',
        transformable: true,
        values: [{ type, valid: true, value: payload }],
      }).value
    ).toBeNull();
  });
  for (const type of ['Point', 'Line', 'Plane', 'Mesh']) {
    it.each([null, undefined, 7, [], {}])(
      `${type} payload %j is an expected failure across checked authoring`,
      (payload) => {
        const record = { type, valid: true, ...(payload === undefined ? {} : { value: payload }) };
        const attribute = {
          class_type: 'Attribute',
          name: 'bad',
          values: [record],
          transformable: true,
        };
        const part = Part.fromData(clone(minimal)),
          before = part.toData();
        const options = {
          name: 'Bad',
          geometry: part.geo,
          collider: part.collider,
          connections: part.connections,
          attributes: [attribute],
        };
        for (const run of [
          () => createAttribute(attributeOptions(attribute)),
          () =>
            createSmartAttribute({
              ...attributeOptions(attribute),
              connections: part.connections,
              connMask: [0],
            }),
          () => createPart(options),
          () => createAdvancedPart(options),
        ]) {
          const result = run();
          expect(result.value).toBeNull();
          expect(result.diagnostics.some((d) => d.severity === 'error')).toBe(true);
        }
        const model = Attribute.fromData(attribute);
        try {
          model.transform(new Matrix4());
          throw new Error('unguarded payload');
        } catch (error) {
          expect(isExpectedError(error)).toBe(true);
        }
        expect(part.toData()).toEqual(before);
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
  it('does not hide unexpected programming failures', () => {
    const bug = new Error('host failure');
    const spy = vi.spyOn(Attribute.prototype, 'transform').mockImplementation(() => {
      throw bug;
    });
    try {
      expect(() =>
        createAttribute({
          name: 'valid',
          values: [{ type: 'Point', valid: true, value: [0, 0, 0] }],
          transformable: true,
        })
      ).toThrow(bug);
    } finally {
      spy.mockRestore();
    }
  });
});
function attributeOptions(attribute) {
  const { name, values, transformable } = attribute;
  return { name, values, transformable };
}
