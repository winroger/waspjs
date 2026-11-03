/** Scalar Field contracts, actual pinned Rhino measurements and intentional boundaries. */
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Matrix4, Mesh, Vector3 } from 'three';
import {
  Aggregation,
  Attribute,
  Field,
  Part,
  PartCatalog,
  Rule,
  SmartAttribute,
} from '../index.js';
import reference from './fixtures/gh-field-reference.json';
import cases from './fixtures/gh-field-cases.json';
import partData from './fixtures/minimal-part.json';
const clone = (value) => globalThis.structuredClone(value);
function numeric(actual, expected, tolerance = 1e-6) {
  if (typeof expected === 'number')
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
  else if (Array.isArray(expected)) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => numeric(actual[index], value, tolerance));
  } else if (expected && typeof expected === 'object') {
    Object.keys(expected).forEach((key) => numeric(actual[key], expected[key], tolerance));
  } else expect(actual).toEqual(expected);
}
const field = () => Field.fromData(reference.growth.field);
function assembly(
  fields = [field()],
  parts = [Part.fromData(reference.growth.base)],
  rules = reference.growth.rules.map(Rule.fromData)
) {
  return new Aggregation('field-test', parts, rules, 42, 0, null, fields);
}
function validState(aggregation) {
  const restored = Aggregation.fromData(aggregation.toData(false));
  expect(restored.getParts().map((p) => [p.id, p.parent, p.children, p.activeConnections])).toEqual(
    aggregation.getParts().map((p) => [p.id, p.parent, p.children, p.activeConnections])
  );
  return restored;
}
describe('native scalar Field reference', () => {
  it('records a new real Rhino capture against the pinned core', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.captured_utc).toContain('2026-10-30');
    expect(reference.provenance.scope).toContain('scalar Field');
  });
  for (const spec of cases.cases) {
    it(`${spec.id}: samples, maximum and rigid transform match native GH`, () => {
      const measured = reference.cases[spec.id];
      const source = clone(measured.data);
      const f = Field.fromData(source);
      const p = f.plane;
      const points = spec.queries.map(([x, y, z]) =>
        p.origin
          .clone()
          .addScaledVector(p.xAxis, x)
          .addScaledVector(p.yAxis, y)
          .addScaledVector(p.zAxis, z)
      );
      numeric(
        points.map((point) => f.returnPtVal(point)),
        measured.samples
      );
      numeric(f.returnHighestPt().origin.toArray(), measured.maximum);
      numeric(f.transform(new Matrix4().makeTranslation(3, -2, 5)).toData(), measured.transformed);
      numeric(f.toData(), measured.data);
      expect(source).toEqual(measured.data);
    });
  }
  it('matches all six native unique-gradient seed/attachment transforms', () => {
    const a = assembly();
    for (const step of reference.growth.steps) {
      expect(a.aggregateField(1).value.completed).toBe(true);
      numeric(
        a.getParts().map((p) => p.center.toArray()),
        step.centers
      );
      const expected = step.transforms.map((data) =>
        Object.keys(data)
          .sort()
          .map((key) => data[key])
      );
      const actual = a.toData(false).aggregated_parts;
      numeric(
        a.getParts().map((p) =>
          Object.keys(actual[p.id].transform)
            .sort()
            .map((key) => actual[p.id].transform[key])
        ),
        expected
      );
      validState(a);
    }
    expect(a.aggregateField(1).value.completed).toBe(false);
    expect(a.getParts()).toHaveLength(6);
  });
});
describe('scalar grid boundaries and ownership', () => {
  it('replaces values atomically, accepts negative maxima and uses the first tied maximum', () => {
    const f = Field.fromData(reference.cases.world.data);
    const values = Array(12).fill(-4);
    values[2] = -2;
    values[8] = -2;
    f.setValues(values);
    expect(f.returnValuesList()).toEqual(values);
    numeric(f.returnHighestPt().origin.toArray(), f.returnPtsList()[2]);
    const snapshot = f.toData();
    expect(() => f.setValues([NaN])).toThrow(/finite scalar/);
    expect(f.toData()).toEqual(snapshot);
    expect(() => f.setValues(values, true)).toThrow(/remasking/);
  });
  it('rejects tensor, mismatched and nonfinite values without guessing a scalar', () => {
    for (const values of [Array(12).fill([1, 0, 0]), Array(12).fill(Infinity), [1, 2]]) {
      expect(() => Field.fromData({ ...clone(reference.cases.world.data), values })).toThrow(
        /finite scalar/
      );
    }
  });
  it('bounds-checks rotated samples and applies floor lookup rather than nearest rounding', () => {
    const f = Field.fromData(reference.cases.rotated.data);
    const p = f.plane;
    const point = p.origin.clone().addScaledVector(p.xAxis, 1.9);
    expect(f.returnPtVal(point)).toBe(0);
    const outside = p.origin.clone().addScaledVector(p.xAxis, -0.001);
    expect(f.contains(outside)).toBe(false);
    expect(() => f.returnPtVal(outside)).toThrow(/outside/);
    expect(() => f.returnPtVal(new Vector3(NaN, 0, 0))).toThrow(/Invalid/);
    f.pts.forEach((point, i) => expect(f.returnPtVal(point)).toBe(i));
  });
  it('preserves metadata and independently owns values, points, plane and boundary geometry', () => {
    const f = field();
    f.boundaries = [new Mesh(new BoxGeometry(1, 1, 1))];
    const raw = f.toData();
    raw.vendor = { values: [1] };
    const a = Field.fromData(raw);
    const b = a.copy();
    b.pts[0].x = 99;
    b.plane.origin.y = 99;
    b.vals[0][0][0] = 99;
    b.boundaries[0].geometry.attributes.position.setX(0, 99);
    const exported = b.toData();
    exported.vendor.values[0] = 99;
    expect(a.toData()).toEqual(Field.fromData(raw).toData());
    expect(a.toData().vendor.values[0]).toBe(1);
    expect(a.boundaries[0].geometry.attributes.position.getX(0)).not.toBe(99);
  });
  it('moves boundaries and points together without changing baked values or source meshes', () => {
    const f = field();
    f.boundaries = [new Mesh(new BoxGeometry(1, 1, 1))];
    const before = f.toData();
    const moved = f.transform(new Matrix4().makeTranslation(3, 4, 5));
    expect(f.toData()).toEqual(before);
    expect(moved.returnValuesList()).toEqual(f.returnValuesList());
    numeric(moved.boundaries[0].position.toArray(), [3, 4, 5]);
    for (const transform of [new Matrix4().makeScale(2, 2, 2), new Matrix4().makeScale(-1, 1, 1)]) {
      expect(() => f.transform(transform)).toThrow(/positive rigid/);
    }
  });
  it('validates counts, resolution, plane and regular-grid correspondence', () => {
    const original = reference.cases.world.data;
    for (const modify of [
      (d) => {
        d.count = [3, 2, 0];
      },
      (d) => {
        d.resolution = 0;
      },
      (d) => {
        d.pts[0][0] += 1;
      },
      (d) => {
        d.pts.pop();
      },
      (d) => {
        d.plane.xaxis = [0, 0, 0];
      },
    ]) {
      const raw = clone(original);
      modify(raw);
      expect(() => Field.fromData(raw)).toThrow();
    }
  });
  it('transports empty grids but refuses to sample or grow before values are set', () => {
    const f = Field.fromData({ ...clone(reference.cases.world.data), values: [] });
    expect(f.toData().values).toEqual([]);
    expect(() => f.returnHighestPt()).toThrow(/no scalar values/);
    const a = assembly([f]);
    expect(a.aggregateField(1)).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
    expect(a.getParts()).toHaveLength(0);
  });
});
describe('Field aggregation lifecycle', () => {
  it('continues both Full and Light imports with the same controlled next attachment', () => {
    const a = assembly();
    expect(a.aggregateField(3).value.completed).toBe(true);
    for (const includeGeometry of [true, false]) {
      const raw = a.toData(includeGeometry);
      raw.vendor = { keep: [1] };
      const snapshot = clone(raw);
      const b = Aggregation.fromData(raw);
      expect(b.aggregateField(1).value.completed).toBe(true);
      numeric(b.getParts().at(-1).center.toArray(), reference.growth.steps[3].centers[3]);
      expect(b.toData().vendor).toEqual(raw.vendor);
      expect(raw).toEqual(snapshot);
      validState(b);
    }
  });
  it('rebuilds after removal, retaining exact sparse IDs and freed slots', () => {
    const a = assembly();
    a.aggregateField(3);
    expect(a.removePartFromAggregation(1).value !== null).toBe(true);
    expect(a.aggregateField(1).value.completed).toBe(true);
    expect(a.getParts().map((p) => p.id)).toEqual([0, 3]);
    expect(a.getParts()[1].parent).toBe(0);
    validState(a);
    a.removePartFromAggregation(0);
    expect(a.aggregateField(1).value.completed).toBe(true);
    expect(a.getParts()[0].id).toBe(4);
    expect(a.aggregateField(1).value.completed).toBe(true);
    expect(a.getParts()[1].parent).toBe(4);
    validState(a);
  });
  it('invalidates cached candidates after manual/random placement and scalar replacement', () => {
    const a = assembly();
    a.placeFirstPart('Block');
    a.recomputeAggregationQueue();
    const candidate = a.getValidPlacementsAtConnection('Block', 0, 1)[0];
    expect(
      a.placePartAtConnection(0, 1, candidate.partName, candidate.connectionBId).value !== null
    ).toBe(true);
    expect(a.aggregateField(1).value.completed).toBe(true);
    expect(a.getParts()).toHaveLength(3);
    validState(a);
    const f = a.getFields()[0];
    f.setValues(f.returnValuesList().map((value) => -value));
    expect(a.aggregateField(1).value.completed).toBe(true);
    expect(a.queueValues.every((value) => value <= 0)).toBe(true);
    validState(a);
    const b = assembly();
    b.aggregateRandom(2);
    b.aggregateField(2);
    validState(b);
  });
  it('keeps the oldest queued rule first on equal scores across reconstruction', () => {
    const f = field();
    f.setValues(f.returnValuesList().map(() => 0));
    const base = Part.fromData(reference.growth.base);
    const other = Part.fromData({ ...clone(reference.growth.base), name: 'Other' });
    const rules = [new Rule('Block', 1, 'Block', 0), new Rule('Block', 1, 'Other', 0)];
    const a = assembly([f], [base, other], rules);
    a.placeFirstPart('Block');
    a.recomputeAggregationQueue();
    expect(a.aggregationQueue.at(-1).partName).toBe('Other');
    const b = Aggregation.fromData(a.toData(false));
    expect(a.aggregateField(1).value.completed).toBe(true);
    expect(b.aggregateField(1).value.completed).toBe(true);
    expect(a.getParts()[1].name).toBe('Other');
    expect(b.getParts()[1].name).toBe('Other');
    validState(a);
    validState(b);
  });
  it('uses named channels and retains null-channel component defaults without modifying base metadata', () => {
    const left = field();
    left.name = 'left';
    const right = field();
    right.name = 'right';
    right.setValues(right.returnValuesList().map((value) => -value));
    const base = Part.fromData(reference.growth.base);
    base.field = 'right';
    const a = assembly([left, right], [base]);
    expect(a.multipleFields).toBe(true);
    expect(a.aggregateField(2).value.completed).toBe(true);
    numeric(a.getParts()[0].center.toArray(), [0, 0, 0]);
    expect(a.getFields().map((f) => f.name)).toEqual(['left', 'right']);
    expect(Aggregation.fromData(a.toData(false)).multipleFields).toBe(true);
    const unspecified = Part.fromData(reference.growth.base);
    const b = assembly([left, right], [unspecified]);
    b.aggregateField(1);
    expect(unspecified.field).toBeNull();
    numeric(b.getParts()[0].center.toArray(), [5, 2, 2]);
    base.field = 'missing';
    expect(() => assembly([left, right], [base])).toThrow(/unknown Field/);
    expect(() => assembly([left, left])).toThrow(/unique/);
  });
  it('owns configured Fields and rejects unregistered queue sources', () => {
    const original = field();
    const a = assembly([original]);
    original.setValues(original.returnValuesList().map(() => 0));
    expect(a.getFields()[0].returnValuesList()).not.toEqual(original.returnValuesList());
    const list = a.getFields();
    list.length = 0;
    expect(a.getFields()).toHaveLength(1);
    expect(() => a.computeNextWithField(Part.fromData(reference.growth.base))).toThrow(
      /registered/
    );
  });
  it('handles zero/invalid counts, an exhausted domain and active type filters without duplicate occupancy', () => {
    const a = assembly();
    expect(a.aggregateField(0).value.completed).toBe(true);
    for (const n of [-1, 1.5, Infinity])
      expect(a.aggregateField(n)).toEqual(
        expect.objectContaining({
          value: null,
          diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
        })
      );
    a.setActivePartTypes([]);
    expect(a.aggregateField(1).value.completed).toBe(false);
    expect(a.getParts()).toHaveLength(0);
    a.setActivePartTypes(null);
    expect(a.aggregateField(20).value.completed).toBe(false);
    expect(a.getParts()).toHaveLength(6);
    validState(a);
  });
  it('does not silently drop Fields in compact output or permit unimplemented combinations', () => {
    const a = assembly();
    expect(() => a.toFileData()).toThrow(/cannot preserve Fields/);
    for (const mode of [1, 2, 3])
      expect(() => Aggregation.fromData({ ...a.toData(), mode })).toThrow();
    expect(
      () =>
        new Aggregation('no', a.getBaseParts(), a.rules, 42, 0, new PartCatalog(['Block'], [2]), [
          field(),
        ])
    ).toThrow(/inventory/);
    const empty = new Aggregation('empty', [], []);
    expect(empty.aggregateField(1)).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
  });
});
describe('temporary native-attribute omission', () => {
  const native = { type: 'RhinoCommonObject', valid: true, value: '{opaque-native-geometry}' };
  const point = { type: 'Point', valid: true, value: [1, 2, 3] };
  it('omits only explicit native values while retaining mixed attribute metadata and transforms', () => {
    const raw = {
      class_type: 'Attribute',
      name: 'mixed',
      transformable: true,
      vendor: { keep: true },
      values: [native, point],
    };
    const before = clone(raw);
    const attr = Attribute.fromData(raw);
    expect(attr.values).toEqual([point]);
    expect(attr.transform(new Matrix4().makeTranslation(1, 0, 0)).values[0].value).toEqual([
      2, 2, 3,
    ]);
    expect(attr.toData().vendor).toEqual(raw.vendor);
    expect(raw).toEqual(before);
    const p = Part.fromData({ ...clone(partData), attributes: [raw] });
    expect(p.copy().attributes[0].values).toEqual([point]);
    expect(
      p.transform(new Matrix4().makeTranslation(1, 0, 0)).attributes[0].values[0].value
    ).toEqual([2, 2, 3]);
  });
  it('retains empty attribute envelopes and SmartAttribute masks, including static native values', () => {
    const attr = new Attribute('native', [native], false);
    expect(attr.toData().values).toEqual([]);
    const smart = new SmartAttribute('native', [native], true, [], []);
    expect(smart.transform(new Matrix4()).toData()).toMatchObject({
      class_type: 'SmartAttribute',
      values: [],
      conn_mask: [],
    });
    const p = Part.fromData({
      ...clone(partData),
      attributes: [attr.toData(), smart.toData(), { arbitrary: { type: 'RhinoCommonObject' } }],
    });
    expect(p.attributes[2]).toEqual({ arbitrary: { type: 'RhinoCommonObject' } });
  });
});
