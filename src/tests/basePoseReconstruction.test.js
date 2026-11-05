/** WaspJS — transformed reusable-base persistence regressions; JS evidence only. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import {
  AdvancedPart,
  Aggregation,
  Collider,
  Part,
  PartCatalog,
  Rule,
  importAggregation,
  loadAggregation,
  preflightDataset,
} from '../index.js';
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
      { vendor: { keep: ['static'] } },
    ];
    const part = advanced
      ? new AdvancedPart(
          source.name,
          source.geo,
          source.connections,
          source.collider,
          source.attributes,
          new Collider([source.geo], true, true, [source.connections[0].copy()], [0])
        )
      : source;
    const transform = i ? pose.clone().multiply(new Matrix4().makeRotationX(0.4)) : pose;
    return part.transform(transform);
  });
}
function assembly(pose, advanced = false, inventory = true) {
  const parts = bases(pose, advanced);
  const catalog = inventory
    ? new PartCatalog(
        parts.map((p) => p.name),
        parts.map(() => 6)
      )
    : null;
  const a = new Aggregation('posed-bases', parts, corpus.rules.map(Rule.fromData), 42, 0, catalog);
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
          expect(
            preflightDataset({
              parts: source.getBaseParts(),
              rules: source.rules,
              catalog: source.catalog,
            }).value
          ).not.toBeNull();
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
    it(`pose ${poseId}: compact reload keeps absolute placement and external bases unchanged`, () => {
      const source = assembly(pose, false, false),
        parts = source.getBaseParts();
      const before = parts.map((p) => p.toData());
      let restored = source;
      for (let cycle = 0; cycle < 3; cycle++) {
        const raw = restored.toFileData(),
          original = clone(raw);
        const result = loadAggregation(raw, parts, source.rules, 42);
        expect(result.diagnostics).toEqual([]);
        restored = result.value;
        restored.collisionCheck = false; // Compact does not carry this setting.
        sameState(restored, source);
        expect(raw).toEqual(original);
      }
      expect(restored.placePartAtConnection(1, 0, 'B', 1).value).not.toBeNull();
      source.placePartAtConnection(1, 0, 'B', 1);
      sameState(restored, source);
      expect(parts.map((p) => p.toData())).toEqual(before);
    });
  }
  it.each([true, false])('preserves Mode-1 additional-collider decisions with Full=%s', (full) => {
    const source = assembly(poses[1], true, false);
    source.mode = 1;
    source.collisionCheck = true;
    const restored = importAggregation({ format: 'core', data: source.toData(full) }).value;
    sameState(restored, source);
    const options = (a) => a.getValidPlacementsForPart('B').map((p) => p.transformedPart.toData());
    numeric(options(restored), options(source));
    const before = restored.toData();
    const actual = restored.placePartAtConnection(1, 0, 'B', 1);
    const expected = source.placePartAtConnection(1, 0, 'B', 1);
    expect(actual.diagnostics).toEqual(expected.diagnostics);
    expect(actual.value === null).toBe(expected.value === null);
    sameState(restored, source);
    if (actual.value === null) expect(restored.toData()).toEqual(before);
  });
  it('recovers only omitted values relative to the base; explicit empty/null data stays explicit', () => {
    const base = bases(poses[1], true)[0];
    const placed = base.transform(new Matrix4().makeTranslation(-2, 4, 1));
    const raw = placed.toData(false, false),
      beforeBase = base.toData();
    delete raw.attributes;
    delete raw.add_collider;
    const before = clone(raw);
    const recovered = AdvancedPart.fromData(raw, base);
    numeric(recovered.toData(), placed.toData());
    numeric(recovered.center.toArray(), placed.center.toArray());
    expect(recovered.additionalCollider.geometry[0].geometry).not.toBe(
      base.additionalCollider.geometry[0].geometry
    );
    raw.attributes = [];
    raw.add_collider = null;
    const cleared = AdvancedPart.fromData(raw, base);
    expect(cleared.attributes).toEqual([]);
    expect(cleared.additionalCollider).toBeNull();
    expect(base.toData()).toEqual(beforeBase);
    delete raw.attributes;
    delete raw.add_collider;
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
