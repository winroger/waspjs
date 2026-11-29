/** WaspJS — transformed reusable-base persistence regressions; JS evidence only. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { Aggregation, Attribute, Collider, Part, Rule, importAggregation } from '../index.js';
import { isExpectedError } from '../contracts/results.js';
import corpus from './fixtures/gh-rules-cases.json';
const clone = (value) => globalThis.structuredClone(value);
const poses = [
  new Matrix4().makeTranslation(10, 0, 0),
  new Matrix4().makeTranslation(7, -3, 2).multiply(new Matrix4().makeRotationZ(0.6)),
];
function numeric(actual, expected) {
  if (typeof expected === 'number') expect(actual).toBeCloseTo(expected, 4);
  else if (Array.isArray(expected)) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((v, i) => numeric(actual[i], v));
  } else if (expected && typeof expected === 'object') {
    expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
    for (const key of Object.keys(expected)) numeric(actual[key], expected[key]);
  } else expect(actual).toEqual(expected);
}
function bases(pose, advanced = false) {
  return corpus.parts.map((raw, i) => {
    const source = Part.fromData(clone(raw));
    source.attributes = [
      {
        class_type: 'Attribute',
        name: 'anchor',
        transformable: true,
        values: [{ type: 'Point', valid: true, value: [0, 0, 0], vendor: 'keep' }],
      },
      {
        class_type: 'Attribute',
        name: 'static',
        transformable: false,
        values: [],
        vendor: { keep: ['static'] },
      },
    ].map(Attribute.fromData);
    // A kept AdvancedPart record: its additional collider follows each placement.
    const part = advanced
      ? Part.fromData({
          ...source.toData(),
          class_type: 'AdvancedPart',
          add_collider: new Collider(
            [source.geo],
            true,
            true,
            [source.connections[0].copy()],
            [0]
          ).toData(),
          adjacency_const: [],
          sub_parts: [],
        })
      : source;
    const transform = i ? pose.clone().multiply(new Matrix4().makeRotationX(0.4)) : pose;
    return part.transform(transform);
  });
}
function assembly(pose, advanced = false) {
  const parts = bases(pose, advanced);
  const a = new Aggregation('posed-bases', parts, corpus.rules.map(Rule.fromData), 42);
  a.collisionCheck = false;
  expect(a.placeFirstPart('A').value).not.toBeNull();
  expect(a.placePartAtConnection(0, 0, 'B', 1).value).not.toBeNull();
  return a;
}
function sameState(actual, expected) {
  numeric(actual.toData(), expected.toData());
  actual
    .getParts()
    .forEach((p, i) => numeric(p.center.toArray(), expected.getParts()[i].center.toArray()));
}
describe('reusable base reference poses', () => {
  for (const [poseId, pose] of poses.entries()) {
    for (const advanced of [false, true]) {
      for (const full of [false, true]) {
        it(`pose ${poseId}, advanced=${advanced}, full=${full}: repeated persistence and continuation`, () => {
          const source = assembly(pose, advanced);
          const baseBefore = source.getBaseParts().map((p) => p.toData());
          let restored = source;
          for (let cycle = 0; cycle < 3; cycle++) {
            const raw = restored.toData(full),
              before = clone(raw);
            const imported = importAggregation({ format: 'core', data: raw });
            expect(imported.diagnostics).toEqual([]);
            restored = imported.value;
            sameState(restored, source);
            expect(raw).toEqual(before);
          }
          // Reconstructed geometry must produce the same collision/preview decision.
          source.collisionCheck = restored.collisionCheck = true;
          const options = (a) =>
            a.getValidPlacementsForPart('B').map((p) => ({
              parentPartId: p.parentPartId,
              connectionId: p.connectionId,
              connectionBId: p.connectionBId,
              data: p.transformedPart.toData(),
            }));
          numeric(options(restored), options(source));
          source.collisionCheck = restored.collisionCheck = false;
          expect(source.placePartAtConnection(1, 0, 'B', 1).value).not.toBeNull();
          expect(restored.placePartAtConnection(1, 0, 'B', 1).value).not.toBeNull();
          sameState(restored, source);
          expect(source.getBaseParts().map((p) => p.toData())).toEqual(baseBefore);
          expect(restored.getParts()[0].geo.geometry).not.toBe(restored.parts.A.geo.geometry);
        });
      }
    }
  }
  it('recovers only omitted values relative to the base; explicit empty data stays explicit', () => {
    const base = bases(poses[1])[0];
    const placed = base.transform(new Matrix4().makeTranslation(-2, 4, 1));
    const raw = placed.toData(false, false),
      beforeBase = base.toData();
    const before = clone(raw);
    const recovered = Part.fromData(raw, base);
    numeric(recovered.toData(), placed.toData());
    numeric(recovered.center.toArray(), placed.center.toArray());
    expect(recovered.geo.geometry).not.toBe(base.geo.geometry);
    raw.attributes = [];
    expect(Part.fromData(raw, base).attributes).toEqual([]);
    expect(base.toData()).toEqual(beforeBase);
    delete raw.attributes;
    expect(raw).toEqual(before);
  });
  it('guards a singular base reference only when reconstruction actually needs its inverse', () => {
    const a = assembly(poses[0]),
      light = a.toData(false),
      full = a.toData();
    light.parts[0].transform.M00 = full.parts[0].transform.M00 = 0;
    expect(importAggregation({ format: 'core', data: light })).toMatchObject({
      value: null,
      diagnostics: [{ code: 'import_failed' }],
    });
    expect(importAggregation({ format: 'core', data: full }).value).not.toBeNull();
    const base = a.parts.A.copy();
    base.transformation.elements[0] = 0;
    try {
      Part.fromData(a.getParts()[0].toData(false, false), base);
      throw new Error('unguarded inverse');
    } catch (error) {
      expect(isExpectedError(error)).toBe(true);
    }
  });
});
