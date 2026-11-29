/** WaspJS tests — Attribute and SmartAttribute values on Parts against GH-Wasp. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import {
  Aggregation,
  Attribute,
  ModelError,
  Part,
  generateRules,
  importAggregation,
} from '../index.js';
import { isExpectedError } from '../contracts/results.js';
import corpus from './fixtures/gh-attribute-cases.json';
import reference from './fixtures/gh-attribute-reference.json';
import smartCorpus from './fixtures/gh-smart-attribute-cases.json';
import smartReference from './fixtures/gh-smart-attribute-reference.json';
import minimal from './fixtures/minimal-part.json';
import rulesCorpus from './fixtures/gh-rules-cases.json';
import {
  clone,
  expectNumeric,
  matrixFromRows,
  thrown,
  translation,
  withoutPlaneZ,
} from './helpers/data.js';
import { boxPart } from './helpers/parts.js';
import { boxAssembly, chain } from './helpers/aggregations.js';

const transforms = corpus.transforms.map(matrixFromRows);
const smartTransforms = smartCorpus.transforms.map(matrixFromRows);
const attributedPart = () =>
  Part.fromData({
    ...clone(minimal),
    attributes: corpus.attributes.map((spec) => clone(spec.data)),
  });
const smartPart = () => Part.fromData(clone(smartReference.base));
const records = (part) => part.attributes.map((attribute) => attribute.toData());
const expectSmart = (actual, expected) =>
  expectNumeric(withoutPlaneZ(actual), withoutPlaneZ(expected));

/** A static Dictionary attribute with nested JSON, to check ownership of copies. */
const nestedRecords = [
  {
    class_type: 'Attribute',
    name: 'beam',
    values: [
      {
        type: 'Dictionary',
        valid: true,
        value: { label: 'beam', details: { sizes: [1, null, true, { depth: 2 }] } },
      },
    ],
    transformable: false,
  },
];
const nestedAttributes = () => nestedRecords.map(Attribute.fromData);
const depth = (attribute) => attribute.values[0].value.details.sizes[3];

/** A Part pose path: source, copy, one or two transforms, or a Full/Light import. */
function partPath(source, path, matrices) {
  const placed = source.transform(matrices[0]);
  if (path === 'source' || path === 'base') return source;
  if (path === 'copied') return source.copy();
  if (path === 'placed') return placed;
  if (path === 'chained') return placed.transform(matrices[1]);
  if (path === 'full') return Part.fromData(placed.toData());
  return Part.fromData(placed.toData(false), source);
}

describe('Attribute against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.capture_adapter).toContain('System integral');
  });

  const paths = ['source', 'copied', 'placed', 'chained', 'imported'];
  it.each(corpus.attributes.flatMap((spec) => paths.map((path) => [spec.id, path, spec])))(
    '%s %s: matches the GH typed values',
    (id, path, spec) => {
      const attribute = Attribute.fromData(clone(spec.data));
      const source = attribute.toData();
      const result =
        path === 'source'
          ? attribute
          : path === 'copied'
            ? attribute.copy()
            : path === 'chained'
              ? attribute.transform(transforms[0]).transform(transforms[1])
              : path === 'imported'
                ? Attribute.fromData(attribute.transform(transforms[0]).toData())
                : attribute.transform(transforms[0]);
      expectNumeric(result.toData(), reference.cases[id][path]);
      expect(attribute.toData()).toEqual(source);
    }
  );

  it('gives copies independent static values where GH aliases them', () => {
    expect(reference.ownership.static_copy_mutates_source).toBe(true);
    const attribute = Attribute.fromData(corpus.attributes[0].data);
    attribute.copy().values[3].value.nested[2].label = 'changed';
    expect(attribute.values[3].value.nested[2].label).toBe('keep');
    attribute.transform(transforms[0]).values[3].value.nested[2].label = 'moved';
    expect(attribute.values[3].value.nested[2].label).toBe('keep');
  });

  it('copies unknown envelope and value metadata without normalizing invalid or vendor values', () => {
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
    const attribute = Attribute.fromData(raw);
    expect(attribute.toData()).toEqual(raw);
    expect(attribute.transform(transforms[0]).toData()).toEqual(raw);
    const result = attribute.toData();
    result.vendor.nested[0] = 7;
    result.values[0].value.points[0][0] = 9;
    expect(attribute.toData()).toEqual(raw);
    expect(reference.unsupported_reader.values.map((value) => value.value)).toEqual([null, null]);
  });

  it('rejects transforming unsupported value types but keeps them as static JSON', () => {
    for (const type of ['String', 'Number', 'Vector', 'BoundingBox', 'Box', 'VendorGeometry']) {
      const value = reference.inventory.find((item) => item.data.type === type)?.data ?? {
        type,
        value: { opaque: true },
        valid: true,
      };
      const attribute = new Attribute('unsupported', [value], true);
      const before = attribute.toData();
      expect(() => attribute.transform(transforms[0])).toThrow(
        /Unsupported transformable attribute/
      );
      expect(attribute.toData()).toEqual(before);
      const fixed = new Attribute('static', [value], false);
      expect(fixed.transform(transforms[0]).values).toEqual([value]);
    }
  });

  it('keeps metadata on a moved Point and leaves Dictionary coordinates static', () => {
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

  it('rejects invalid points, invalid records and non-rigid transforms', () => {
    const attribute = Attribute.fromData(corpus.attributes[1].data);
    expect(() => attribute.transform(new Matrix4().makeScale(2, 1, 1))).toThrow(/rigid/);
    expect(() => attribute.transform(new Matrix4().makeScale(-1, 1, 1))).toThrow(/rigid/);
    attribute.values[0].valid = false;
    expect(() => attribute.transform(transforms[0])).toThrow(/Unsupported/);
    attribute.values[0].valid = true;
    attribute.values[0].value = [NaN, 2, 3];
    expect(() => attribute.transform(transforms[0])).toThrow(/coordinates/);
    expect(() => new Attribute('bad', {}, false)).toThrow(ModelError);
    expect(() => new Attribute('bad', {}, false)).toThrow(/array/);
  });
});

describe('Attribute typed value guards', () => {
  const validValues = {
    Point: [0, 0, 0],
    Line: { from: [0, 0, 0], to: [1, 0, 0] },
    Plane: minimal.connections[0].plane,
    Mesh: minimal.geometry,
  };

  it.each(Object.entries(validValues))(
    'keeps metadata of a valid %s value and of a static null value',
    (type, payload) => {
      const record = { type, valid: true, value: clone(payload), vendor: { keep: ['value'] } };
      const values = [record];
      const moved = new Attribute('valid', values, true).transform(translation(2, 3, 4));
      expect(moved.values[0].vendor).toEqual(record.vendor);
      const staticValues = [{ type, valid: true, value: null, vendor: record.vendor }];
      expect(new Attribute('valid', staticValues, false).transform(new Matrix4()).values).toEqual(
        staticValues
      );
      expect(values[0]).toEqual(record);
    }
  );

  it.each(Object.keys(validValues))(
    'reads a malformed %s value but raises an expected error when transforming it',
    (type) => {
      for (const payload of [null, undefined, 7, [], {}]) {
        const record = { type, valid: true, ...(payload === undefined ? {} : { value: payload }) };
        const data = {
          class_type: 'Attribute',
          name: 'bad',
          values: [record],
          transformable: true,
        };
        const attribute = Attribute.fromData(data);
        expect(isExpectedError(thrown(() => attribute.transform(new Matrix4())))).toBe(true);
        expect(attribute.toData()).toEqual(data);
      }
    }
  );

  it('imports malformed typed values and guards their later transform', () => {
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
      const imported = importAggregation({ format: 'core', data: source.toData() }).value;
      expect(imported).not.toBeNull();
      const error = thrown(() => imported.parts.A.transform(new Matrix4()));
      expect(isExpectedError(error)).toBe(true);
    }
  });
});

describe('Part attributes against GH-Wasp', () => {
  it.each(['base', 'copied', 'placed', 'full', 'light'])(
    '%s: matches the GH Part attributes and keeps the source Part',
    (path) => {
      const source = attributedPart();
      const before = source.toData();
      expectNumeric(records(partPath(source, path, transforms)), reference.part_paths[path]);
      expect(source.toData()).toEqual(before);
    }
  );

  it('places attributes once when rebuilding a legacy Light record without attributes', () => {
    const source = attributedPart();
    const raw = source.transform(transforms[0]).toData(false, false);
    expectNumeric(records(Part.fromData(raw, source)), reference.part_paths.placed);
    expect(reference.part_paths.legacy_missing).toEqual([]);
    raw.attributes = [];
    expect(Part.fromData(raw, source).attributes).toEqual([]);
  });

  it('transforms the GH SmartAttribute payload when transformable and keeps it static otherwise', () => {
    const raw = clone(reference.deferred.smart);
    const base = attributedPart();
    const part = new Part('A', base.geo, [], base.collider, [Attribute.fromData(raw)]);
    expectNumeric(
      part.transform(transforms[0]).attributes[0].values,
      reference.deferred.smart_transformed.values
    );
    raw.transformable = false;
    const fixed = new Part('A', base.geo, [], base.collider, [Attribute.fromData(raw)]);
    expect(records(fixed.transform(transforms[0]))).toEqual([raw]);
  });

  it.each([true, false])(
    'keeps placed attributes through Aggregation export and import (Full=%s)',
    (full) => {
      const base = attributedPart();
      const placed = base.transform(transforms[0]);
      placed.id = 0;
      const aggregation = new Aggregation('attributes', [base], [], 42);
      aggregation.aggregatedParts = [placed];
      const exported = aggregation.toData(full);
      const before = clone(exported);
      const loaded = Aggregation.fromData(exported);
      expectNumeric(records(loaded.aggregatedParts[0]), reference.part_paths.placed);
      const again = Aggregation.fromData(loaded.toData(full));
      expectNumeric(records(again.aggregatedParts[0]), reference.part_paths.placed);
      expect(exported).toEqual(before);
    }
  );

  it.each([
    ['Attribute', clone(corpus.attributes[1].data)],
    ['SmartAttribute', clone(smartCorpus.attributes.find((item) => item.name === 'typed_point'))],
  ])('moves a typed %s with the Part in manual docking and keeps the base', (_type, record) => {
    const part = Part.fromData({ ...clone(rulesCorpus.parts[0]), attributes: [record] });
    const aggregation = new Aggregation('dock', [part], generateRules({ parts: [part] }).value, 42);
    aggregation.placeFirstPart('A');
    const placed = aggregation.placePartAtConnection(0, 0, 'A', 1).value;
    expect(placed).not.toBeNull();
    expect(placed.attributes[0].values[0].value).toEqual([3, 2, 3]);
    expect(aggregation.parts.A.attributes[0].values[0].value).toEqual([1, 2, 3]);
    if (record.connections) {
      expectSmart(placed.attributes[0].toData().connections, record.connections);
      expectSmart(records(aggregation.parts.A), [record]);
    }
  });
});

describe('Part attribute records', () => {
  it('owns copies of its Attributes on construction, export and import', () => {
    const input = nestedAttributes();
    const base = attributedPart();
    const part = new Part('A', base.geo, [], base.collider, input);
    expect(part.attributes[0]).toBeInstanceOf(Attribute);
    depth(input[0]).depth = 9;
    expect(records(part)).toEqual(nestedRecords);
    const data = part.toData();
    expect(data.attributes).toEqual(nestedRecords);
    data.attributes[0].values[0].value.details.sizes[3].depth = 8;
    expect(records(part)).toEqual(nestedRecords);
    const restored = Part.fromData(JSON.parse(JSON.stringify(part.toData())));
    expect(records(restored)).toEqual(nestedRecords);
    depth(restored.attributes[0]).depth = 7;
    expect(records(part)).toEqual(nestedRecords);
  });

  it('gives copied and transformed Parts their own attribute values', () => {
    const base = attributedPart();
    const part = new Part('A', base.geo, [], base.collider, nestedAttributes());
    const copied = part.copy();
    const transformed = part.transform(translation(1, 2, 3));
    expect(records(copied)).toEqual(nestedRecords);
    expect(records(transformed)).toEqual(nestedRecords);
    depth(copied.attributes[0]).depth = 8;
    depth(transformed.attributes[0]).depth = 9;
    expect(records(part)).toEqual(nestedRecords);
  });

  it('defaults missing attributes to an empty list for constructed and legacy Parts', () => {
    const base = attributedPart();
    const part = new Part('A', base.geo, [], base.collider);
    expect(part.attributes).toEqual([]);
    const data = part.toData();
    delete data.attributes;
    expect(Part.fromData(data).attributes).toEqual([]);
    expect(Part.fromData(data).toData().attributes).toEqual([]);
  });

  it('reads an attribute without class_type as Attribute and writes the marker', () => {
    const entry = { name: 'wasp.catalog', values: [], transformable: false };
    const part = Part.fromData({ ...clone(minimal), attributes: [entry] });
    expect(part.attributes[0]).toBeInstanceOf(Attribute);
    expect(part.toData().attributes[0]).toEqual({ class_type: 'Attribute', ...entry });
    const other = { ...entry, class_type: 'Other' };
    expect(() => Part.fromData({ ...clone(minimal), attributes: [other] })).toThrow(ModelError);
  });

  it('rejects attribute entries that are not Attribute records or instances', () => {
    for (const entry of [{ values: [], transformable: true }, null, 'label'])
      expect(() => Part.fromData({ ...clone(minimal), attributes: [entry] })).toThrow(ModelError);
    const error = thrown(() =>
      Part.fromData({ ...clone(minimal), attributes: [{ values: [], transformable: true }] })
    );
    expect(error).toMatchObject({ code: 'invalid_attributes', path: 'attributes[0].name' });
    const base = attributedPart();
    const record = corpus.attributes[1].data;
    expect(() => new Part('A', base.geo, [], base.collider, [record])).toThrow(ModelError);
  });

  it.each([true, false])(
    'exports independent per-Part attribute edits of placed Parts (Full=%s)',
    (includeGeometry) => {
      const base = boxPart('A');
      base.attributes = nestedAttributes();
      const placed = chain(boxAssembly({ parts: [base] }), 2);
      depth(placed.aggregatedParts[1].attributes[0]).depth = 5;
      expect(records(placed.aggregatedParts[0])).toEqual(nestedRecords);
      expect(records(placed.parts.A)).toEqual(nestedRecords);
      const data = placed.toData(includeGeometry);
      expect(data.parts[0].attributes).toEqual(nestedRecords);
      expect(data.aggregated_parts['0'].attributes).toEqual(nestedRecords);
      expect(data.aggregated_parts['1'].attributes[0].values[0].value.details.sizes[3].depth).toBe(
        5
      );
      const restored = Aggregation.fromData(data);
      expect(records(restored.parts.A)).toEqual(nestedRecords);
      expect(records(restored.aggregatedParts[0])).toEqual(nestedRecords);
      expect(depth(restored.aggregatedParts[1].attributes[0]).depth).toBe(5);
      depth(restored.aggregatedParts[1].attributes[0]).depth = 6;
      expect(data.aggregated_parts['1'].attributes[0].values[0].value.details.sizes[3].depth).toBe(
        5
      );
    }
  );

  it('gives legacy Light placed Parts without attributes independent copies of the base attributes', () => {
    const base = boxPart('A');
    base.attributes = nestedAttributes();
    const aggregation = chain(boxAssembly({ parts: [base] }), 2);
    const data = aggregation.toData(false);
    delete data.aggregated_parts['0'].attributes;
    delete data.aggregated_parts['1'].attributes;
    const restored = Aggregation.fromData(data);
    expect(restored.aggregatedParts.map(records)).toEqual([nestedRecords, nestedRecords]);
    depth(restored.aggregatedParts[0].attributes[0]).depth = 6;
    expect(records(restored.aggregatedParts[1])).toEqual(nestedRecords);
    expect(records(restored.parts.A)).toEqual(nestedRecords);
  });
});

describe('Native RhinoCommon attribute values', () => {
  const native = { type: 'RhinoCommonObject', valid: true, value: '{opaque-native-geometry}' };
  const point = { type: 'Point', valid: true, value: [1, 2, 3] };

  it('omits only native values and keeps mixed attribute metadata and transforms', () => {
    const raw = {
      class_type: 'Attribute',
      name: 'mixed',
      transformable: true,
      vendor: { keep: true },
      values: [native, point],
    };
    const before = clone(raw);
    const attribute = Attribute.fromData(raw);
    expect(attribute.values).toEqual([point]);
    expect(attribute.transform(translation(1)).values[0].value).toEqual([2, 2, 3]);
    expect(attribute.toData().vendor).toEqual(raw.vendor);
    expect(raw).toEqual(before);
    const part = Part.fromData({ ...clone(minimal), attributes: [raw] });
    expect(part.copy().attributes[0].values).toEqual([point]);
    expect(part.transform(translation(1)).attributes[0].values[0].value).toEqual([2, 2, 3]);
  });

  it('keeps empty attribute envelopes and SmartAttribute masks, also for static native values', () => {
    const attribute = new Attribute('native', [native], false);
    expect(attribute.toData().values).toEqual([]);
    const smart = {
      class_type: 'SmartAttribute',
      name: 'native',
      values: [native],
      transformable: true,
      connections: [],
      conn_mask: [],
    };
    const part = Part.fromData({ ...clone(minimal), attributes: [attribute.toData(), smart] });
    expect(part.transform(new Matrix4()).attributes[1].toData()).toEqual({ ...smart, values: [] });
  });
});

describe('SmartAttribute records against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(smartReference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(smartReference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
  });

  it.each(['source', 'copied', 'placed', 'chained', 'full', 'light'])(
    '%s: keeps the GH values, slot frames and masks on the Part',
    (path) => {
      const source = smartPart();
      const before = source.toData();
      expectSmart(
        records(partPath(source, path, smartTransforms)),
        smartReference.part_paths[path]
      );
      expect(source.toData()).toEqual(before);
    }
  );

  it('gives copies independent connections, masks and static values where GH shares them', () => {
    expect(smartReference.ownership).toMatchObject({
      connections_shared: true,
      mask_shared: true,
      values_shared: true,
    });
    const source = smartPart();
    for (const copy of [source.copy(), source.transform(smartTransforms[0])]) {
      copy.attributes[0].values[0].value = 'changed';
      const record = copy.attributes[0].toData();
      record.connections[0].id = 77;
      record.connections[0].plane.origin[0] = 123;
      record.conn_mask[0] = -1;
      expect(copy.attributes[0].toData().conn_mask[0]).not.toBe(-1);
    }
    expectSmart(records(source), smartReference.part_paths.source);
  });

  it('keeps unknown envelope, connection, plane and value metadata independently', () => {
    const data = clone(smartCorpus.attributes[0]);
    data.vendor = { nested: [1] };
    data.connections[0].vendor = { nested: [2] };
    data.connections[0].plane.vendor = { nested: [3] };
    data.values[0].vendor = { nested: [4] };
    const base = smartPart();
    const source = new Part('A', base.geo, [], base.collider, [Attribute.fromData(data)]);
    const copy = source.copy().transform(smartTransforms[0]).attributes[0].toData();
    expect(copy).toEqual(data);
    copy.vendor.nested[0] = 8;
    copy.connections[0].vendor.nested[0] = 8;
    copy.connections[0].plane.vendor.nested[0] = 8;
    expect(source.attributes[0].toData()).toEqual(data);
  });

  it('places SmartAttributes once when rebuilding a legacy Light record without attributes', () => {
    const base = smartPart();
    const raw = base.transform(smartTransforms[0]).toData(false, false);
    expectSmart(records(Part.fromData(raw, base)), smartReference.part_paths.placed);
    raw.attributes = [];
    expect(Part.fromData(raw, base).attributes).toEqual([]);
  });
});

// Optional second leg: native GH readers check the JS exports.
if (process.env.WASP_ATTRIBUTE_OUTPUT) {
  const placed = attributedPart().transform(transforms[0]);
  writeFileSync(
    process.env.WASP_ATTRIBUTE_OUTPUT,
    JSON.stringify({ full: placed.toData(), light: placed.toData(false) }, null, 2) + '\n'
  );
}
if (process.env.WASP_SMART_OUTPUT) {
  const source = smartPart();
  const exports = {};
  for (const [key, part] of [
    ['placed', source.transform(smartTransforms[0])],
    ['chained', source.transform(smartTransforms[0]).transform(smartTransforms[1])],
  ])
    exports[key] = { base: source.toData(), full: part.toData(), light: part.toData(false) };
  writeFileSync(
    process.env.WASP_SMART_OUTPUT,
    JSON.stringify({ part_exports: exports }, null, 2) + '\n'
  );
}
