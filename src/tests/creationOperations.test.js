/** Shared authoring workflow regressions; source JS evidence, not native GH measurements. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  createPart,
  createConnectionsFromPlanes,
  Plane,
  Collider,
  Part,
  Aggregation,
  generateRules,
  Attribute,
} from '../index.js';
const plane = (side = 1) =>
  new Plane(
    new THREE.Vector3(side * 0.5, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(side, 0, 0)
  );
function inputs() {
  const geometry = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  const { value: connections } = createConnectionsFromPlanes({
    planes: [plane(1), plane(-1)],
    types: ['end'],
  });
  return {
    name: 'Block',
    geometry,
    collider: new Collider([geometry]),
    connections,
    attributes: [{ vendor: { label: 'custom', dimensions: [1, 2, 3] } }],
  };
}
const errors = (result) => result.diagnostics.filter((d) => d.severity === 'error');
describe('plane-connection creation', () => {
  it.each([undefined, [], [''], ['end'], ['a', 'b']])(
    'applies type defaults/broadcasting for %j',
    (types) => {
      const planes = [plane(1), plane(-1)];
      const before = planes.map((p) => p.toData());
      const result = createConnectionsFromPlanes({ planes, types });
      expect(result.diagnostics).toEqual([]);
      expect(result.value.map((c) => c.type)).toEqual(
        !types?.length ? ['', ''] : types.length === 1 ? [types[0], types[0]] : types
      );
      expect(result.value.map((c) => [c.part, c.id])).toEqual([
        ['', -1],
        ['', -1],
      ]);
      result.value[0].plane.origin.x = 20;
      expect(planes.map((p) => p.toData())).toEqual(before);
    }
  );
  it('collects independent indexed errors and produces no partial list', () => {
    const result = createConnectionsFromPlanes({
      planes: [plane(), null],
      types: ['bad_type', 'ok', 'extra'],
    });
    expect(result.value).toBeNull();
    expect(errors(result).map((d) => d.path)).toEqual(['planes[1]', 'types[0]', 'types']);
  });
  it.each([
    null,
    {},
    { planes: [] },
    { planes: [plane()], types: null },
    { planes: [plane()], types: new Array(1) },
    { planes: new Array(1) },
    { planes: [plane()], ignored: true },
  ])('rejects malformed options %j', (options) => {
    expect(createConnectionsFromPlanes(options).value).toBeNull();
  });
  it('rejects mutated nonfinite/degenerate frames without normalizing the caller', () => {
    const p = plane();
    p.xAxis.set(0, 0, 0);
    const result = createConnectionsFromPlanes({ planes: [p] });
    expect(errors(result)[0]).toMatchObject({ path: 'planes[0]', code: 'invalid_frame' });
    expect(p.xAxis.length()).toBe(0);
    p.origin.x = Infinity;
    expect(errors(createConnectionsFromPlanes({ planes: [p] }))[0].path).toBe('planes[0].origin');
  });
});
describe('basic Part creation', () => {
  it('copies geometry, collider, connections and metadata without changing constructor ownership', () => {
    const options = inputs();
    const before = options.connections.map((c) => c.toData());
    const result = createPart(options);
    expect(result.diagnostics).toEqual([]);
    const part = result.value;
    expect(part).toBeInstanceOf(Part);
    expect(part.connections.map((c) => [c.part, c.id])).toEqual([
      ['Block', 0],
      ['Block', 1],
    ]);
    expect(options.connections.map((c) => c.toData())).toEqual(before);
    part.geo.geometry.attributes.position.setX(0, 20);
    part.collider.geometry[0].geometry.attributes.position.setX(0, 30);
    part.connections[0].plane.origin.x = 50;
    part.attributes[0].vendor.label = 'changed';
    expect(options.geometry.geometry.attributes.position.getX(0)).toBe(0.5);
    expect(options.attributes[0].vendor.label).toBe('custom');
    expect(part.geo.material).toBe(options.geometry.material);
    expect(part.geo.geometry).not.toBe(part.collider.geometry[0].geometry);
    // Direct constructor deliberately retains its existing ownership contract.
    new Part('Direct', options.geometry, options.connections, options.collider, []);
    expect(options.connections[0].part).toBe('Direct');
  });
  it('accepts an explicit mesh collider and supported typed attributes', () => {
    const options = inputs();
    options.collider = options.geometry;
    options.attributes.push(
      new Attribute('anchor', [{ type: 'Point', valid: true, value: [0, 0, 0] }], true)
    );
    const result = createPart(options);
    expect(result.value).toBeInstanceOf(Part);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.attributes[1].name).toBe('anchor');
  });
  it('returns size and complexity warnings alongside a valid result', () => {
    const geometry = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.001, 0.001, 10, 10, 10));
    const result = createPart({ name: 'Tiny', geometry, collider: geometry });
    expect(result.value).toBeInstanceOf(Part);
    expect(result.diagnostics.map((d) => [d.severity, d.code])).toEqual([
      ['warning', 'complex_collider'],
      ['warning', 'small_part'],
    ]);
  });
  it('collects independent failures and preserves inputs even when attributes fail late', () => {
    const options = inputs();
    const before = options.connections.map((c) => c.toData());
    options.name = 'Bad_Name';
    options.tolerance = 0;
    options.attributes = [
      {
        class_type: 'Attribute',
        name: 'bad',
        transformable: true,
        values: [{ type: 'Unsupported', value: {} }],
      },
    ];
    const result = createPart(options);
    expect(result.value).toBeNull();
    expect(errors(result).map((d) => d.path)).toEqual(['name', 'tolerance', 'attributes[0]']);
    expect(options.connections.map((c) => c.toData())).toEqual(before);
  });
  it.each([
    (o) => {
      o.collider = undefined;
    },
    (o) => {
      o.collider = new Collider([]);
    },
    (o) => {
      o.connections = [null];
    },
    (o) => {
      o.connections = new Array(1);
    },
    (o) => {
      o.attributes = [{ class_type: 'Attribute', values: { forEach: 3 } }];
    },
    (o) => {
      o.attributes = [undefined];
    },
    (o) => {
      o.attributes = new Array(1);
    },
    (o) => {
      o.attributes = [{ value: Infinity }];
    },
    (o) => {
      o.attributes = [{ value: () => 1 }];
    },
    (o) => {
      o.attributes = [{ class_type: 'Attribute', values: [{ type: 'RhinoCommonObject' }] }];
    },
    (o) => {
      o.geometry.geometry.attributes.position.setX(0, NaN);
    },
    (o) => {
      o.geometry.geometry.index.setX(0, 99999);
    },
    (o) => {
      o.geometry.position.x = Infinity;
    },
    (o) => {
      o.subParts = [];
    },
  ])('rejects invalid/unsupported authoring input without mutating connections (%#)', (edit) => {
    const options = inputs();
    const connections = options.connections;
    const before = connections.map((c) => c.toData());
    edit(options);
    const result = createPart(options);
    expect(result.value).toBeNull();
    expect(errors(result).length).toBeGreaterThan(0);
    expect(connections.map((c) => c.toData())).toEqual(before);
  });
  it('handles cyclic metadata and unsafe finite geometry without incidental exceptions', () => {
    const options = inputs();
    const cyclic = {};
    cyclic.self = cyclic;
    options.attributes = [cyclic];
    expect(createPart(options).value).toBeNull();
    const position = new THREE.BufferAttribute(
      new Float64Array([1e200, 0, 0, 0, 1e200, 0, 0, 0, 1e200]),
      3
    );
    const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', position));
    expect(createPart({ name: 'Huge', geometry: mesh, collider: mesh }).value).toBeNull();
  });
  it('creates datasets usable for placement and Full/Light export/reload', () => {
    const { value: part } = createPart(inputs());
    const assembly = new Aggregation('Created', [part], generateRules([part]).value, 42);
    expect(assembly.placeFirstPart('Block').value !== null).toBe(true);
    const candidate = assembly.getValidPlacementsForPart('Block')[0];
    expect(candidate).toBeDefined();
    expect(
      assembly.placePartAtConnection(
        candidate.parentPartId,
        candidate.connectionId,
        candidate.partName,
        candidate.connectionBId
      ).value !== null
    ).toBe(true);
    for (const full of [true, false]) {
      const data = JSON.parse(JSON.stringify(assembly.toData(full)));
      const restored = Aggregation.fromData(data);
      expect(restored.getParts()).toHaveLength(2);
      expect(restored.getParts()[0].attributes).toEqual(part.attributes);
    }
  });
  it('does not impose authoring naming policy on legacy imports', () => {
    const { value: part } = createPart(inputs());
    const data = part.toData();
    data.name = 'Legacy_Name';
    expect(Part.fromData(data).name).toBe('Legacy_Name');
    expect(createPart({ ...inputs(), name: 'Legacy_Name' }).value).toBeNull();
  });
});
