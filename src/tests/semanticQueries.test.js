/** Checked semantic queries; source JS evidence distinct from native component measurements. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  getAttributeValuesByName,
  filterPartsByName,
  getValidSmartAttributes,
  createPart,
  createAttribute,
  createSmartAttribute,
  createConnectionsFromPlanes,
  createAdvancedPart,
  Aggregation,
  Part,
  Plane,
} from '../index.js';
function part(name = 'A', attributes = []) {
  const geometry = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  const planes = [1, -1].map(
    (side) =>
      new Plane(
        new THREE.Vector3(side * 0.5, 0, 0),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(side, 0, 0)
      )
  );
  return createPart({
    name,
    geometry,
    collider: geometry,
    connections: createConnectionsFromPlanes({ planes }).value,
    attributes,
  }).value;
}
const record = (name, values) => ({ name, values });
const warnings = (result) =>
  result.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);
describe('named Attribute values', () => {
  it('copies values as stored, with nested/unknown metadata and no model mutation', () => {
    const p = part('A', [
      record('vendor', [
        { type: 'Dictionary', valid: true, value: { nested: [1, 2] }, extra: { keep: true } },
      ]),
    ]);
    const before = p.toData();
    const result = getAttributeValuesByName({ part: p, name: 'vendor' });
    expect(result.diagnostics).toEqual([]);
    expect(result.value).toEqual({ found: true, matchCount: 1, values: p.attributes[0].values });
    expect(p.toData()).toEqual(before);
    result.value.values[0].value.nested.push(3);
    result.value.values[0].extra.keep = false;
    expect(p.toData()).toEqual(before);
    p.attributes[0].values[0].value.nested[0] = 9;
    expect(
      getAttributeValuesByName({ part: p, name: 'vendor' }).value.values[0].value.nested[0]
    ).toBe(9);
    expect(result.value.values[0].value.nested[0]).toBe(1);
  });
  it('distinguishes missing, one empty match and a last empty duplicate', () => {
    const p = part('A', [record('empty', []), record('same', [1]), record('same', [])]);
    const missing = getAttributeValuesByName({ part: p, name: 'missing' });
    expect(missing.value).toEqual({ found: false, matchCount: 0, values: [] });
    expect(warnings(missing)).toEqual(['attribute_not_found']);
    const empty = getAttributeValuesByName({ part: p, name: 'empty' });
    expect(empty.value).toEqual({ found: true, matchCount: 1, values: [] });
    expect(empty.diagnostics).toEqual([]);
    const duplicate = getAttributeValuesByName({ part: p, name: 'same' });
    expect(duplicate.value).toEqual({ found: true, matchCount: 2, values: [] });
    expect(warnings(duplicate)).toEqual(['duplicate_attribute']);
  });
  it('last-match selection does not reinterpret earlier duplicate payloads or unnamed metadata', () => {
    const p = part();
    p.attributes = [null, 5, { opaque: true }, record('same', undefined), record('same', ['last'])];
    const result = getAttributeValuesByName({ part: p, name: 'same' });
    expect(result.value).toEqual({ found: true, matchCount: 2, values: ['last'] });
    expect(warnings(result)).toEqual(['duplicate_attribute']);
  });
  it.each(['Legacy_Name', '', '__proto__', 'Vendor.With Spaces'])(
    'looks up exact legacy/empty name %j without authoring restrictions',
    (name) => {
      const p = part('A', [record(name, [42])]);
      expect(getAttributeValuesByName({ part: p, name }).value.values).toEqual([42]);
      expect(getAttributeValuesByName({ part: p, name: name + 'x' }).value.found).toBe(false);
    }
  );
  it.each([
    (p) => {
      p.attributes = null;
    },
    (p) => {
      p.attributes = [record('bad', undefined)];
    },
    (p) => {
      p.attributes = [record('bad', [NaN])];
    },
    (p) => {
      p.attributes = [record('bad', [() => 1])];
    },
    (p) => {
      p.attributes = [record('bad', new Array(1))];
    },
    (p) => {
      const cycle = {};
      cycle.self = cycle;
      p.attributes = [record('bad', [cycle])];
    },
  ])('returns no partial snapshot for invalid selected data (%#)', (change) => {
    const p = part();
    change(p);
    const attributes = p.attributes;
    const result = getAttributeValuesByName({ part: p, name: 'bad' });
    expect(result.value).toBeNull();
    expect(
      result.diagnostics.some((d) => d.severity === 'error' && d.path.startsWith('part.attributes'))
    ).toBe(true);
    expect(p.attributes).toBe(attributes);
  });
  it.each([
    null,
    {},
    { part: {}, name: 'x' },
    { part: part(), name: 1 },
    { part: part(), name: 'x', copy: true },
  ])('rejects malformed options %j', (options) => {
    expect(getAttributeValuesByName(options).value).toBeNull();
  });
  it('reads already-placed values once through Full and Light Part roundtrips', () => {
    const attr = createAttribute({
      name: 'anchor',
      values: [{ type: 'Point', valid: true, value: [1, 2, 3], vendor: { keep: [1] } }],
      transformable: true,
    }).value;
    const base = part('A', [attr]);
    const placed = base.transform(new THREE.Matrix4().makeTranslation(10, 0, 0));
    for (const full of [true, false]) {
      const loaded = Part.fromData(JSON.parse(JSON.stringify(placed.toData(full, full))), base);
      const result = getAttributeValuesByName({ part: loaded, name: 'anchor' });
      expect(result.value.values[0].value).toEqual([11, 2, 3]);
      expect(result.value.values[0].vendor.keep).toEqual([1]);
    }
  });
  it('retains generic last-match versus existing geometric SmartAttribute first-match semantics', () => {
    const smart = (text) =>
      createSmartAttribute({ name: 'same', values: [{ type: 'String', valid: true, value: text }] })
        .value;
    const p = part('A', [smart('first'), smart('last')]);
    const a = new Aggregation('smart', [p], [], 42);
    expect(a.placeFirstPart('A').value !== null).toBe(true);
    const generic = getAttributeValuesByName({ part: a.getParts()[0], name: 'same' });
    expect(generic.value.matchCount).toBe(2);
    expect(generic.value.values[0].value).toBe('last');
    expect(getValidSmartAttributes(a, ['same']).value[0][0][0].value).toBe('first');
  });
  it('supports AdvancedPart through the same semantic lookup without deconstruction', () => {
    const p = part();
    const advanced = createAdvancedPart({
      name: 'Advanced',
      geometry: p.geo,
      collider: p.collider,
      attributes: [record('tag', ['x'])],
    }).value;
    expect(getAttributeValuesByName({ part: advanced, name: 'tag' }).value.values).toEqual(['x']);
  });
});
describe('grouped Part filtering', () => {
  it('preserves requested/source ordering, duplicates and masks across definitions and instances', () => {
    const a = part('A'),
      b = part('B');
    const placed = a.transform(new THREE.Matrix4().makeTranslation(10, 0, 0));
    placed.id = 77;
    const parts = [b, placed, a, a];
    const names = ['A', 'missing', 'A', 'B'];
    const result = filterPartsByName({ parts, names });
    expect(result.value.map((row) => row.name)).toEqual(names);
    expect(result.value[0].parts).toEqual([placed, a, a]);
    expect(result.value[0].parts[0]).toBe(placed);
    expect(result.value[0].mask).toEqual([false, true, true, true]);
    expect(result.value[1]).toEqual({
      name: 'missing',
      parts: [],
      mask: [false, false, false, false],
    });
    expect(result.value[3].parts).toEqual([b]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'part_name_not_found',
        path: 'names[1]',
        severity: 'warning',
      }),
    ]);
    expect(parts).toEqual([b, placed, a, a]);
    expect(placed.id).toBe(77);
  });
  it('owns row/parts/mask containers but deliberately retains live model references', () => {
    const p = part();
    const input = [p];
    const { value } = filterPartsByName({ parts: input, names: ['A', 'A'] });
    expect(value[0]).not.toBe(value[1]);
    expect(value[0].parts).not.toBe(value[1].parts);
    expect(value[0].mask).not.toBe(value[1].mask);
    value[0].mask[0] = false;
    value[0].parts.pop();
    expect(input).toEqual([p]);
    expect(value[1].mask).toEqual([true]);
    expect(value[1].parts[0]).toBe(p);
    value[1].parts[0].id = 12;
    expect(p.id).toBe(12);
  });
  it('accepts empty collections and warns separately for every missing request', () => {
    expect(filterPartsByName({ parts: [], names: [] })).toEqual({ value: [], diagnostics: [] });
    expect(filterPartsByName({ parts: [part()], names: [] })).toEqual({
      value: [],
      diagnostics: [],
    });
    const missing = filterPartsByName({ parts: [], names: ['A', 'A'] });
    expect(missing.value).toEqual([
      { name: 'A', parts: [], mask: [] },
      { name: 'A', parts: [], mask: [] },
    ]);
    expect(missing.diagnostics.map((d) => d.path)).toEqual(['names[0]', 'names[1]']);
  });
  it('matches names literally without case folding or reserved-name conversion', () => {
    const p = part();
    p.name = 'Legacy_Name';
    const empty = part();
    empty.name = '';
    const result = filterPartsByName({
      parts: [p, empty],
      names: ['legacy_name', 'Legacy_Name', ''],
    });
    expect(result.value.map((row) => row.mask)).toEqual([
      [false, false],
      [true, false],
      [false, true],
    ]);
  });
  it.each([
    null,
    {},
    { parts: {}, names: [] },
    { parts: [null], names: ['A'] },
    { parts: new Array(1), names: ['A'] },
    { parts: [part()], names: new Array(1) },
    { parts: [part()], names: [1] },
    { parts: [part()], names: null },
    { parts: [part().toData()], names: ['A'] },
    { parts: [], names: [], snapshot: true },
  ])('rejects malformed/mixed transport input without partial rows (%#)', (options) => {
    expect(filterPartsByName(options).value).toBeNull();
  });
  it('leaves real assembly state untouched before and after export/reload', () => {
    const p = part();
    const a = new Aggregation('query', [p], [], 42);
    expect(a.placeFirstPart('A').value !== null).toBe(true);
    for (const full of [true, false]) {
      const loaded = Aggregation.fromData(JSON.parse(JSON.stringify(a.toData(full))));
      const before = loaded.toData();
      const result = filterPartsByName({ parts: loaded.getParts(), names: ['A', 'none'] });
      expect(result.value[0].parts[0]).toBe(loaded.getParts()[0]);
      expect(loaded.toData()).toEqual(before);
    }
  });
});
describe('existing SmartAttribute query argument boundary', () => {
  it('returns array values or checked argument diagnostics consistently', () => {
    const empty = new Aggregation('empty', [], []);
    expect(getValidSmartAttributes(empty, ['x']).value).toEqual([]);
    for (const ids of [new Array(1), [1], [], null]) {
      const result = getValidSmartAttributes(empty, ids);
      expect(result.value).toBeNull();
      expect(result.diagnostics[0].code).toMatch(/invalid_name/);
    }
    expect(getValidSmartAttributes(null, ['x'])).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
    expect(getValidSmartAttributes(empty, ['x'], NaN)).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
  });
});
