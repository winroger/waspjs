/** WaspJS — GH records without JS behaviour are kept, written back and placed as mode 0. */
import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { Aggregation, Attribute, Part, Rule, importAggregation } from '../index.js';
import advancedCorpus from './fixtures/gh-advanced-part-cases.json';
import advancedReference from './fixtures/gh-advanced-part-reference.json';
import aggregationReference from './fixtures/gh-aggregation-reference.json';
import catalogReference from './fixtures/gh-catalog-reference.json';
import fieldReference from './fixtures/gh-field-reference.json';
import smartReference from './fixtures/gh-smart-attribute-reference.json';
const clone = (value) => globalThis.structuredClone(value);
const transforms = advancedCorpus.transforms.map((rows) => new Matrix4().set(...rows.flat()));
const advancedKeys = ['class_type', 'add_collider', 'adjacency_const', 'sub_parts'];
const pick = (record, keys) => Object.fromEntries(keys.map((key) => [key, record[key]]));
// GH omits redundant Z in planes; the comparison does not hide other fields.
function numeric(actual, expected) {
  if (typeof expected === 'number') expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-5);
  else if (Array.isArray(expected)) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, i) => numeric(actual[i], value));
  } else if (expected && typeof expected === 'object') {
    const keys = (value) =>
      Object.keys(value)
        .filter((key) => key !== 'zaxis')
        .sort();
    expect(keys(actual)).toEqual(keys(expected));
    keys(expected).forEach((key) => numeric(actual[key], expected[key]));
  } else expect(actual).toEqual(expected);
}

/**
 * A GH-captured Full/Light inventory aggregation extended with other GH-captured records:
 * mode 1, a scalar Field, an AdvancedPart base and placed instance, and SmartAttributes.
 * The global constraint record is synthetic opaque data.
 */
function keptData(variant) {
  const data = clone(catalogReference.aggregations.limited_two[variant]);
  const smart = clone(smartReference.part_paths.source);
  const placed = clone(advancedReference.parts.blocked.placed.data);
  data.mode = 1;
  data.field = [clone(fieldReference.growth.field)];
  data.global_constraints = [{ type: 'plane', vendor: { keep: true } }];
  data.parts[0].attributes = smart;
  data.parts.push(clone(advancedReference.parts.blocked.source.data));
  for (const record of Object.values(data.aggregated_parts)) record.attributes = clone(smart);
  placed.id = 2;
  if (variant === 'light') {
    delete placed.geometry;
    delete placed.collider;
  }
  data.aggregated_parts['2'] = placed;
  data.aggregated_parts_sequence.push(2);
  data.graph['2'] = {};
  return data;
}

describe('kept GH records without JS behaviour', () => {
  for (const variant of ['full', 'light']) {
    it(`${variant}: writes field, catalog, constraints, mode, AdvancedPart and SmartAttribute records back unchanged`, () => {
      const data = keptData(variant),
        before = clone(data);
      const result = importAggregation({ format: 'core', data });
      expect(result.value).toBeInstanceOf(Aggregation);
      const out = result.value.toData(variant === 'full');
      for (const key of ['field', 'catalog', 'global_constraints', 'mode'])
        expect(out[key]).toEqual(data[key]);
      const base = out.parts.find((p) => p.name === 'B');
      expect(pick(base, advancedKeys)).toEqual(pick(data.parts[1], advancedKeys));
      expect(pick(out.aggregated_parts[2], advancedKeys)).toEqual(
        pick(data.aggregated_parts[2], advancedKeys)
      );
      expect(out.parts[0].attributes).toEqual(data.parts[0].attributes);
      for (const id of data.aggregated_parts_sequence)
        expect(out.aggregated_parts[id].attributes).toEqual(data.aggregated_parts[id].attributes);
      expect(
        importAggregation({ format: 'core', data: out }).value.toData(variant === 'full')
      ).toMatchObject(pick(out, ['field', 'catalog', 'global_constraints', 'mode']));
      expect(data).toEqual(before);
    });
    it(`${variant}: warns once for each kept feature that is not evaluated`, () => {
      const result = importAggregation({ format: 'core', data: keptData(variant) });
      expect(result.diagnostics).toEqual(
        ['data.mode', 'data.field', 'data.catalog', 'data.global_constraints'].map((path) =>
          expect.objectContaining({ severity: 'warning', code: 'feature_not_supported', path })
        )
      );
    });
  }
  it('does not warn for GH empty defaults or mode 0', () => {
    expect(
      importAggregation({ format: 'core', data: aggregationReference.full }).diagnostics
    ).toEqual([]);
  });
  it('places and grows in a kept mode-1 aggregation as mode 0', () => {
    const a = importAggregation({ format: 'core', data: keptData('full') }).value;
    a.collisionCheck = false;
    const placed = a.placePartAtConnection(1, 0, 'A', 1).value;
    expect(placed).not.toBeNull();
    expect(a.aggregateRandom(1).value.completed).toBe(true);
    expect(a.toData().mode).toBe(1);
    const base = a.parts.A;
    const relative = placed.transformation.clone().multiply(base.transformation.clone().invert());
    const records = (part) => part.attributes.map((attribute) => attribute.toData());
    records(placed).forEach((attribute, i) => {
      expect(pick(attribute, ['connections', 'conn_mask'])).toEqual(
        pick(records(base)[i], ['connections', 'conn_mask'])
      );
    });
    numeric(records(placed), records(base.transform(relative)));
  });
});

describe('GH additional-collider records', () => {
  for (const spec of advancedCorpus.parts) {
    for (const path of ['placed', 'chained']) {
      it(`${spec.id} ${path}: moves the kept additional collider as GH AdvancedPart.transform`, () => {
        const source = Part.fromData(clone(advancedReference.parts[spec.id].source.data));
        const before = source.toData();
        let result = source.transform(transforms[0]);
        if (path === 'chained') result = result.transform(transforms[1]);
        const expected = advancedReference.parts[spec.id][path].data;
        numeric(pick(result.toData(), advancedKeys), pick(expected, advancedKeys));
        expect(source.toData()).toEqual(before);
      });
    }
  }
  const twins = advancedCorpus.placements.filter(
    (spec) =>
      spec.id.endsWith('-mode1') && advancedReference.placements[spec.id.replace('mode1', 'mode0')]
  );
  for (const spec of twins) {
    it(`${spec.id}: places as the measured GH mode-0 case and moves kept records`, () => {
      const expected = advancedReference.placements[spec.id.replace('mode1', 'mode0')];
      const bases = advancedReference.placements[spec.id].bases.map((d) => Part.fromData(clone(d)));
      const smart = clone(smartReference.part_paths.source.find((a) => a.name === 'typed_point'));
      bases[1].attributes = [Attribute.fromData(smart)];
      const a = new Aggregation('mode-1', bases, [new Rule('A', 0, 'B', 0)], 42, spec.mode);
      a.collisionCheck = spec.coll_check;
      a.placeFirstPart('A');
      if (spec.posed_root) {
        a.aggregatedParts[0] = Part.fromData(clone(advancedReference.placements[spec.id].root));
        a.aggregatedParts[0].resetPart(a.rules);
      }
      const candidates = a.getValidPlacementsForPart('B');
      expect(candidates).toHaveLength(expected.query_count);
      const placed = a.placePartAtConnection(0, 0, 'B', 0).value;
      expect(placed !== null).toBe(expected.random_placed);
      if (!placed) return;
      const transform = candidates[0].transform;
      const attribute = placed.attributes[0].toData();
      expect(attribute.connections).toEqual(smart.connections);
      expect(attribute.conn_mask).toEqual(smart.conn_mask);
      const point = new Vector3(...smart.values[0].value).applyMatrix4(transform);
      expect(new Vector3(...attribute.values[0].value).distanceTo(point)).toBeLessThan(1e-6);
      const data = placed.toData();
      expect(data.class_type).toBe('AdvancedPart');
      numeric(data.add_collider, a.parts.B.transform(transform).toData().add_collider);
    });
  }
});
