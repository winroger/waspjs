/** Checked creation integration; existing native fixtures remain separate evidence. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  createCollider,
  createAttribute,
  createSmartAttribute,
  createRule,
  parseRule,
  createAdvancedPart,
  createPart,
  createConnectionsFromPlanes,
  generateRules,
  createPartCatalog,
  Part,
  Collider,
  Rule,
  AdvancedPart,
  Attribute,
  SmartAttribute,
  Aggregation,
  Plane,
} from '../index.js';
function base(name = 'A') {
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
  }).value;
}
const point = () => [{ type: 'Point', value: [1, 2, 3], valid: true }];
const errorPaths = (result) =>
  result.diagnostics.filter((d) => d.severity === 'error').map((d) => d.path);
describe('checked Collider creation', () => {
  it('copies buffers/associated frames, applies GH null flags and remains usable for Part creation', () => {
    const p = base();
    const result = createCollider({
      geometry: [p.geo],
      connections: [p.connections[0]],
      multiple: null,
      checkAll: null,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.value).toBeInstanceOf(Collider);
    expect(result.value.multiple).toBe(false);
    expect(result.value.checkAll).toBe(false);
    result.value.geometry[0].geometry.attributes.position.setX(0, 55);
    result.value.connections[0].plane.origin.x = 44;
    expect(p.geo.geometry.attributes.position.getX(0)).toBe(0.5);
    expect(p.connections[0].plane.origin.x).toBe(0.5);
    expect(
      createPart({
        name: 'Copied',
        geometry: p.geo,
        collider: createCollider({ geometry: [p.geo] }).value,
      }).value
    ).toBeInstanceOf(Part);
  });
  it.each([
    {},
    { geometry: [] },
    { geometry: [null] },
    { geometry: [base().geo], connections: new Array(2) },
    { geometry: [base().geo], multiple: 'yes' },
  ])('rejects unsupported collider authoring %j', (options) => {
    expect(createCollider(options).value).toBeNull();
  });
  it('keeps high complexity advisory', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 10, 10, 10));
    const result = createCollider({ geometry: [mesh] });
    expect(result.value).toBeInstanceOf(Collider);
    expect(result.diagnostics[0]).toMatchObject({ code: 'complex_collider', severity: 'warning' });
  });
});
describe('checked Rule creation and parsing', () => {
  it.each([
    undefined,
    null,
    [],
    [null],
    [undefined],
    new Array(1),
    [{}],
    [{ name: 'A', connections: null }],
  ])('reports malformed endpoint prerequisites with definitions %j', (parts) => {
    const result = createRule({
      parts,
      partA: undefined,
      connectionA: -1,
      partB: 'A',
      connectionB: 0,
    });
    expect(result.value).toBeNull();
    expect(errorPaths(result)).toContain('partA');
    expect(errorPaths(result)).toContain('connectionA');
    expect(
      errorPaths(result).some((path) => ['parts', 'partB', 'connectionB'].includes(path))
    ).toBe(true);
  });
  it('keeps independent endpoint diagnostics without changing malformed source data', () => {
    const parts = [null, { name: 'A', connections: null }];
    const before = globalThis.structuredClone(parts);
    const result = createRule({
      parts,
      partA: undefined,
      connectionA: 0,
      partB: 'A',
      connectionB: 0,
    });
    expect(result.value).toBeNull();
    expect(errorPaths(result)).toEqual(['partA', 'connectionB']);
    expect(parts).toEqual(before);
    const invalidId = createRule({
      parts,
      partA: 'missing',
      connectionA: -1,
      partB: 'A',
      connectionB: NaN,
    });
    expect(errorPaths(invalidId)).toEqual(['connectionA', 'partA', 'connectionB']);
  });
  it('validates references, preserves active metadata and places/export/reloads actual Parts', () => {
    const parts = [base('A'), base('B')];
    const structured = createRule({
      parts,
      partA: 'A',
      connectionA: 0,
      partB: 'B',
      connectionB: 1,
      active: false,
    });
    const parsed = parseRule({ parts, text: 'A|0_B|1', active: false });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.value).toBeInstanceOf(Rule);
    expect(parsed.value.toData()).toEqual(structured.value.toData());
    expect(parsed.value.active).toBe(false);
    const assembly = new Aggregation('Factory', parts, [parsed.value], 42);
    expect(assembly.placeFirstPart('A').value !== null).toBe(true);
    expect(assembly.placePartAtConnection(0, 0, 'B', 1).value !== null).toBe(true);
    for (const full of [true, false])
      expect(
        Aggregation.fromData(JSON.parse(JSON.stringify(assembly.toData(full)))).getParts()
      ).toHaveLength(2);
  });
  it.each(['A|0_B|1_extra', 'A|0_B|1\n', 'A|0_B|1>0_1', 'A|x_B|1', null])(
    'rejects incomplete/sequence text %j',
    (text) => {
      expect(parseRule({ text, parts: [base('A'), base('B')] }).value).toBeNull();
    }
  );
  it('rejects missing, ambiguous and dangling endpoints without changing definitions', () => {
    const p = base();
    const before = p.toData();
    const options = {
      parts: [p, p],
      partA: 'A',
      connectionA: 999,
      partB: 'missing',
      connectionB: -1,
    };
    const result = createRule(options);
    expect(result.value).toBeNull();
    expect(errorPaths(result)).toContain('partA');
    expect(errorPaths(result)).toContain('partB');
    expect(errorPaths(result)).toContain('connectionB');
    expect(p.toData()).toEqual(before);
    expect(
      createRule({ ...options, parts: [p], partB: 'A', connectionB: 0 }).diagnostics[0].code
    ).toBe('unknown_connection');
  });
  it('permits structured references to supported legacy names without ambiguous text parsing', () => {
    const data = base().toData();
    data.name = 'Legacy_Name';
    const legacy = Part.fromData(data);
    expect(
      createRule({
        parts: [legacy],
        partA: legacy.name,
        partB: legacy.name,
        connectionA: 0,
        connectionB: 1,
      }).value
    ).toBeInstanceOf(Rule);
  });
});
describe('checked attributes', () => {
  it('creates independent typed values, supports transforms and preserves static metadata', () => {
    const values = point();
    const result = createAttribute({ name: 'anchor_name', values, transformable: true });
    expect(result.value).toBeInstanceOf(Attribute);
    expect(
      result.value.transform(new THREE.Matrix4().makeTranslation(5, 0, 0)).values[0].value
    ).toEqual([6, 2, 3]);
    result.value.values[0].value[0] = 100;
    expect(values[0].value).toEqual([1, 2, 3]);
    const metadata = createAttribute({
      name: 'vendor',
      values: [{ valid: true, type: 'Dictionary', value: { label: 'x' } }],
      transformable: null,
    });
    expect(metadata.value.transformable).toBe(false);
    expect(metadata.value.toData().values[0].value).toEqual({ label: 'x' });
  });
  it.each([
    { name: '', values: point() },
    { name: 'x', values: [] },
    { name: 'x', values: [{ type: 'RhinoCommonObject' }] },
    { name: 'x', values: [{ type: 'unknown', value: 1 }], transformable: true },
    { name: 'x', values: point(), transformable: 'false' },
  ])('rejects unsupported attribute creation %j', (options) =>
    expect(createAttribute(options).value).toBeNull()
  );
  it('validates SmartAttribute slot IDs/masks and snapshots values and frames', () => {
    const p = base();
    const values = point();
    const before = p.connections[0].toData();
    const result = createSmartAttribute({
      name: 'slot',
      values,
      transformable: true,
      connections: [p.connections[0]],
      connMask: [1],
    });
    expect(result.value).toBeInstanceOf(SmartAttribute);
    result.value.connections[0].plane.origin.x = 90;
    expect(p.connections[0].toData()).toEqual(before);
    expect(
      createSmartAttribute({ name: 'slot', values, connections: p.connections, connMask: [1] })
        .value
    ).toBeNull();
    const unassigned = createConnectionsFromPlanes({ planes: [p.connections[0].plane] }).value;
    expect(
      createSmartAttribute({ name: 'slot', values, connections: unassigned, connMask: [1] }).value
    ).toBeNull();
    expect(
      createSmartAttribute({ name: 'slot', values, connections: [p.connections[0]], connMask: [2] })
        .value
    ).toBeNull();
    const empty = createSmartAttribute({ name: 'slot', values });
    expect(empty.value).toBeInstanceOf(SmartAttribute);
    expect(empty.diagnostics[0].severity).toBe('warning');
  });
});
describe('bounded AdvancedPart authoring and existing Operations', () => {
  it('composes checked base authoring with independent additional colliders and transport', () => {
    const p = base();
    const extra = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1));
    extra.position.x = 10;
    const options = {
      name: 'Advanced',
      geometry: p.geo,
      collider: p.collider,
      connections: p.connections,
      additionalCollider: extra,
      field: 'priority',
    };
    const before = p.toData();
    const result = createAdvancedPart(options);
    expect(result.value).toBeInstanceOf(AdvancedPart);
    expect(result.diagnostics).toEqual([]);
    const data = result.value.toData();
    expect(data.field).toBe('priority');
    expect(AdvancedPart.fromData(data).additionalCollider.geometry).toHaveLength(1);
    result.value.additionalCollider.geometry[0].geometry.attributes.position.setX(0, 45);
    expect(extra.geometry.attributes.position.getX(0)).toBeCloseTo(0.05);
    expect(p.toData()).toEqual(before);
  });
  it.each(['supports', 'subParts', 'adjacencyConstraints', 'orientationConstraints'])(
    'rejects unsupported %s without downgrading',
    (key) => {
      const p = base();
      const result = createAdvancedPart({
        name: 'Advanced',
        geometry: p.geo,
        collider: p.collider,
        [key]: [{}],
      });
      expect(result.value).toBeNull();
      expect(errorPaths(result)).toContain(key);
    }
  );
  it('retains legacy catalog/generator return styles while providing contextual input failures', () => {
    const p = base();
    expect(createPartCatalog([p], [3], null, null).value.dict.A).toBe(3);
    expect(generateRules([p], null, null, null, ['>']).value).toHaveLength(4);
    expect(generateRules([p], true, true, false, ['x>>y'])).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
    expect(createPartCatalog([p], [1n])).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
    expect(createPartCatalog([p, p], [2])).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
    expect(generateRules([{ name: 'bad', connections: [null] }])).toEqual(
      expect.objectContaining({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ severity: 'error' })]),
      })
    );
  });
});
