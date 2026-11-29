/** WaspJS — Attribute comparisons measured in the pinned Rhino/GH core. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import * as api from '../index.js';
import { Attribute, Part, Aggregation, ModelError } from '../index.js';
import corpus from './fixtures/gh-attribute-cases.json';
import reference from './fixtures/gh-attribute-reference.json';
import fixture from './fixtures/minimal-part.json';
import dockingCorpus from './fixtures/gh-rules-cases.json';
const clone = (value) => globalThis.structuredClone(value);
const transforms = corpus.transforms.map((rows) => new Matrix4().set(...rows.flat()));
const attrs = () => corpus.attributes.map((spec) => clone(spec.data));
const base = () => Part.fromData({ ...clone(fixture), attributes: attrs() });
const records = (part) => part.attributes.map((attribute) => attribute.toData());
function numeric(actual, expected) {
  if (typeof expected === 'number') expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-5);
  else if (Array.isArray(expected)) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((v, i) => numeric(actual[i], v));
  } else if (expected && typeof expected === 'object') {
    expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
    Object.keys(expected).forEach((k) => numeric(actual[k], expected[k]));
  } else expect(actual).toEqual(expected);
}
describe('GH Attribute counterpart', () => {
  it('uses actual pinned Rhino execution and declares the capture-only scalar adapter', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.capture_adapter).toContain('System integral');
  });
  for (const spec of corpus.attributes) {
    for (const path of ['source', 'copied', 'placed', 'chained', 'imported']) {
      it(`${spec.id} ${path}: matches GH typed values`, () => {
        const a = Attribute.fromData(clone(spec.data));
        const source = a.toData();
        const result =
          path === 'source'
            ? a
            : path === 'copied'
              ? a.copy()
              : path === 'chained'
                ? a.transform(transforms[0]).transform(transforms[1])
                : path === 'imported'
                  ? Attribute.fromData(a.transform(transforms[0]).toData())
                  : a.transform(transforms[0]);
        numeric(result.toData(), reference.cases[spec.id][path]);
        expect(a.toData()).toEqual(source);
      });
    }
  }
  it('retains independent static values instead of the GH alias', () => {
    expect(reference.ownership.static_copy_mutates_source).toBe(true);
    const a = Attribute.fromData(corpus.attributes[0].data);
    const b = a.copy();
    b.values[3].value.nested[2].label = 'changed';
    expect(a.values[3].value.nested[2].label).toBe('keep');
    const c = a.transform(transforms[0]);
    c.values[3].value.nested[2].label = 'moved';
    expect(a.values[3].value.nested[2].label).toBe('keep');
  });
  it('copies unknown envelope/value metadata without normalizing invalid or vendor payloads', () => {
    const raw = {
      class_type: 'Attribute',
      name: 'unknown',
      transformable: false,
      vendor: { nested: [1, 2] },
      values: [
        {
          type: 'VendorGeometry',
          valid: false,
          value: { points: [[1, 2, 3]] },
          metadata: { keep: true },
        },
      ],
    };
    const a = Attribute.fromData(raw);
    expect(a.toData()).toEqual(raw);
    expect(a.transform(transforms[0]).toData()).toEqual(raw);
    const result = a.toData();
    result.vendor.nested[0] = 7;
    result.values[0].value.points[0][0] = 9;
    expect(a.toData()).toEqual(raw);
    expect(reference.unsupported_reader.values.map((v) => v.value)).toEqual([null, null]);
  });
  for (const type of ['String', 'Number', 'Vector', 'BoundingBox', 'Box', 'VendorGeometry']) {
    it(`${type}: rejects unsupported transformable values while retaining static JSON`, () => {
      const value = reference.inventory.find((v) => v.data.type === type)?.data ?? {
        type,
        value: { opaque: true },
        valid: true,
      };
      const a = new Attribute('unsupported', [value], true);
      const before = a.toData();
      expect(() => a.transform(transforms[0])).toThrow(/Unsupported transformable attribute/);
      expect(a.toData()).toEqual(before);
      expect(new Attribute('static', [value], false).transform(transforms[0]).values).toEqual([
        value,
      ]);
    });
  }
  it('preserves metadata on a transformed Point and leaves embedded dictionary coordinates static', () => {
    const raw = clone(corpus.attributes[1].data);
    raw.extra = { keep: 1 };
    raw.values[0].extra = { keep: 2 };
    const moved = Attribute.fromData(raw).transform(transforms[0]).toData();
    expect(moved.extra).toEqual(raw.extra);
    expect(moved.values[0].extra).toEqual(raw.values[0].extra);
    expect(moved.values[0].value).toEqual([8, 21, 33]);
    const metadata = new Attribute(
      'dictionary',
      [{ type: 'Dictionary', valid: true, value: { position: [1, 2, 3] } }],
      false
    );
    expect(metadata.transform(transforms[0]).toData()).toEqual(metadata.toData());
  });
  it('rejects invalid points, invalid records and affine/reflected placements explicitly', () => {
    const a = Attribute.fromData(corpus.attributes[1].data);
    expect(() => a.transform(new Matrix4().makeScale(2, 1, 1))).toThrow(/rigid/);
    expect(() => a.transform(new Matrix4().makeScale(-1, 1, 1))).toThrow(/rigid/);
    a.values[0].valid = false;
    expect(() => a.transform(transforms[0])).toThrow(/Unsupported/);
    a.values[0].valid = true;
    a.values[0].value = [NaN, 2, 3];
    expect(() => a.transform(transforms[0])).toThrow(/coordinates/);
    expect(() => new Attribute('bad', {}, false)).toThrow(/array/);
  });
  it('retains the historical Smart/Internal inventory; InternalTransform remains deferred', () => {
    expect(reference.deferred.smart.class_type).toBe('SmartAttribute');
    expect(reference.deferred.smart_connections_shared).toBe(true);
    expect(reference.deferred.internal.class_type).toBe('Attribute');
    expect(reference.deferred.internal_source_position).toBe(0.25);
    expect(reference.deferred.internal_copy_position).toBe(0.5);
    expect(reference.deferred.internal_transform_position).toBe(0.5);
    expect(api).not.toHaveProperty('SmartAttribute');
    expect(api).not.toHaveProperty('InternalTransform');
    expect(api).not.toHaveProperty('transformAttributeValue');
    expect(api).not.toHaveProperty('copyAttributes');
    expect(api).not.toHaveProperty('transformAttributes');
  });
});
describe('Part attribute integration', () => {
  for (const path of ['base', 'copied', 'placed', 'full', 'light']) {
    it(`${path}: matches actual GH Part attributes and preserves input/base`, () => {
      const source = base();
      const before = source.toData();
      const placed = source.transform(transforms[0]);
      const result =
        path === 'base'
          ? source
          : path === 'copied'
            ? source.copy()
            : path === 'placed'
              ? placed
              : path === 'full'
                ? Part.fromData(placed.toData())
                : Part.fromData(placed.toData(false), source);
      numeric(records(result), reference.part_paths[path]);
      expect(source.toData()).toEqual(before);
    });
  }
  it('stores independent Attribute instances', () => {
    const original = Attribute.fromData(corpus.attributes[1].data);
    const p = new Part('A', base().geo, [], base().collider, [original]);
    expect(p.attributes[0]).toBeInstanceOf(Attribute);
    expect(p.attributes[0].toData()).toEqual(original.toData());
    original.values[0].value[0] = 99;
    expect(p.attributes[0].values[0].value[0]).toBe(1);
  });
  it('reconstructs missing legacy Light attributes with placement exactly once', () => {
    const source = base();
    const raw = source.transform(transforms[0]).toData(false, false);
    const loaded = Part.fromData(raw, source);
    numeric(records(loaded), reference.part_paths.placed);
    expect(reference.part_paths.legacy_missing).toEqual([]);
    raw.attributes = [];
    expect(Part.fromData(raw, source).attributes).toEqual([]);
  });
  it('reads an attribute without class_type as Attribute and writes the marker', () => {
    const entry = { name: 'wasp.catalog', values: [], transformable: false };
    const part = Part.fromData({ ...clone(fixture), attributes: [entry] });
    expect(part.attributes[0]).toBeInstanceOf(Attribute);
    expect(part.toData().attributes[0]).toEqual({ class_type: 'Attribute', ...entry });
    expect(() =>
      Part.fromData({ ...clone(fixture), attributes: [{ ...entry, class_type: 'Other' }] })
    ).toThrow(ModelError);
  });
  it('rejects attribute entries that are not Attribute records', () => {
    for (const entry of [{ values: [], transformable: true }, null, 'label']) {
      expect(() => Part.fromData({ ...clone(fixture), attributes: [entry] })).toThrow(ModelError);
    }
    const error = (() => {
      try {
        Part.fromData({ ...clone(fixture), attributes: [{ values: [], transformable: true }] });
      } catch (thrown) {
        return thrown;
      }
    })();
    expect(error).toMatchObject({ code: 'invalid_attributes', path: 'attributes[0].name' });
    const record = corpus.attributes[1].data;
    expect(() => new Part('A', base().geo, [], base().collider, [record])).toThrow(ModelError);
  });
  it('transforms the previously inventoried Smart payload and retains static JSON', () => {
    const raw = clone(reference.deferred.smart);
    const p = new Part('A', base().geo, [], base().collider, [Attribute.fromData(raw)]);
    numeric(
      p.transform(transforms[0]).attributes[0].values,
      reference.deferred.smart_transformed.values
    );
    raw.transformable = false;
    const staticPart = new Part('A', base().geo, [], base().collider, [Attribute.fromData(raw)]);
    expect(records(staticPart.transform(transforms[0]))).toEqual([raw]);
  });
  it.each([true, false])(
    'retains transformed attributes through core aggregation roundtrip (Full=%s)',
    (full) => {
      const p = base();
      const placed = p.transform(transforms[0]);
      placed.id = 0;
      const a = new Aggregation('attributes', [p], [], 42);
      a.aggregatedParts = [placed];
      const exported = a.toData(full);
      const before = clone(exported);
      const loaded = Aggregation.fromData(exported);
      numeric(records(loaded.aggregatedParts[0]), reference.part_paths.placed);
      numeric(
        records(Aggregation.fromData(loaded.toData(full)).aggregatedParts[0]),
        reference.part_paths.placed
      );
      expect(exported).toEqual(before);
    }
  );
  it('moves attributes in actual manual docking alongside geometry and frames', () => {
    const part = Part.fromData({
      ...clone(dockingCorpus.parts[0]),
      attributes: [clone(corpus.attributes[1].data)],
    });
    const a = new Aggregation('dock', [part], api.generateRules({ parts: [part] }).value, 42);
    a.placeFirstPart('A');
    const placed = a.placePartAtConnection(0, 0, 'A', 1);
    expect(placed.value !== null).toBe(true);
    expect(placed.value.attributes[0].values[0].value).toEqual([3, 2, 3]);
    expect(a.parts.A.attributes[0].values[0].value).toEqual([1, 2, 3]);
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
    const p = Part.fromData({ ...clone(fixture), attributes: [raw] });
    expect(p.copy().attributes[0].values).toEqual([point]);
    expect(
      p.transform(new Matrix4().makeTranslation(1, 0, 0)).attributes[0].values[0].value
    ).toEqual([2, 2, 3]);
  });
  it('retains empty attribute envelopes and SmartAttribute masks, including static native values', () => {
    const attr = new Attribute('native', [native], false);
    expect(attr.toData().values).toEqual([]);
    const smart = {
      class_type: 'SmartAttribute',
      name: 'native',
      values: [native],
      transformable: true,
      connections: [],
      conn_mask: [],
    };
    const p = Part.fromData({
      ...clone(fixture),
      attributes: [attr.toData(), smart],
    });
    expect(p.transform(new Matrix4()).attributes[1].toData()).toEqual({ ...smart, values: [] });
  });
});
if (process.env.WASP_ATTRIBUTE_OUTPUT) {
  const source = base();
  const placed = source.transform(transforms[0]);
  writeFileSync(
    process.env.WASP_ATTRIBUTE_OUTPUT,
    JSON.stringify({ full: placed.toData(), light: placed.toData(false) }, null, 2) + '\n'
  );
}
