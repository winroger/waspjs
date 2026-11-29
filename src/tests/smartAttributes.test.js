/** WaspJS — kept GH SmartAttribute records and blocked-connection surface queries. */
import { describe, expect, it } from 'vitest';
import { Matrix4, BufferGeometry, Float32BufferAttribute, Mesh, Group } from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import * as api from '../index.js';
import { Attribute, Part, Aggregation, Collider, meshFromData } from '../index.js';
import corpus from './fixtures/gh-smart-attribute-cases.json';
import reference from './fixtures/gh-smart-attribute-reference.json';
import dockingCorpus from './fixtures/gh-rules-cases.json';
const clone = (value) => globalThis.structuredClone(value);
const transforms = corpus.transforms.map((rows) => new Matrix4().set(...rows.flat()));
const base = () => Part.fromData(clone(reference.base));
const records = (part) => part.attributes.map((attribute) => attribute.toData());
// GH omits redundant Z in planes. This comparison does not hide other fields.
function normalized(value) {
  if (Array.isArray(value)) return value.map(normalized);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) => key !== 'zaxis' || !('origin' in value && 'xaxis' in value && 'yaxis' in value)
      )
      .map(([key, item]) => [key, normalized(item)])
  );
}
function numeric(actual, expected) {
  if (typeof expected === 'number') expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-5);
  else if (Array.isArray(expected)) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, i) => numeric(actual[i], value));
  } else if (expected && typeof expected === 'object') {
    expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
    Object.keys(expected).forEach((key) => numeric(actual[key], expected[key]));
  } else expect(actual).toEqual(expected);
}
function compare(actual, expected) {
  numeric(normalized(actual), normalized(expected));
}
function make(spec) {
  const part = base();
  if ('connection0_z' in spec) part.connections[0].plane.origin.z = spec.connection0_z;
  let parts = [
    part,
    ...spec.blockers.map((blocker, i) => {
      const mesh = meshFromData(corpus.meshes[blocker.mesh]);
      mesh.position.fromArray(blocker.offset);
      return new Part(
        'obstacle' + i,
        mesh,
        [],
        new Collider([]),
        [],
        100,
        blocker.same_id ? 0 : i + 1
      );
    }),
  ];
  if ('pose' in spec) parts = parts.map((p) => p.transform(transforms[spec.pose]));
  const aggregation = new Aggregation('smart', [base()], [], 42);
  aggregation.collisionCheck = false;
  aggregation.aggregatedParts = parts;
  return aggregation;
}
describe('SmartAttribute records measured in GH', () => {
  it('identifies native source/runtime and the component-only capture adapter', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.component_body).toContain('verified original main');
    expect(reference.provenance.wasp_global_tolerance).toBe(0.002);
    expect(api).not.toHaveProperty('SmartAttribute');
  });
  for (const path of ['source', 'copied', 'placed', 'chained', 'full', 'light']) {
    it(`${path}: keeps measured values, slot frames and masks on the Part`, () => {
      const source = base();
      const before = source.toData();
      const placed = source.transform(transforms[0]);
      const result =
        path === 'source'
          ? source
          : path === 'copied'
            ? source.copy()
            : path === 'placed'
              ? placed
              : path === 'chained'
                ? placed.transform(transforms[1])
                : path === 'full'
                  ? Part.fromData(placed.toData())
                  : Part.fromData(placed.toData(false), source);
      compare(records(result), reference.part_paths[path]);
      expect(source.toData()).toEqual(before);
    });
  }
  it('provides independent connections/masks/static values rather than GH aliases', () => {
    expect(reference.ownership).toMatchObject({
      connections_shared: true,
      mask_shared: true,
      values_shared: true,
    });
    const source = base();
    for (const copy of [source.copy(), source.transform(transforms[0])]) {
      copy.attributes[0].values[0].value = 'changed';
      const record = copy.attributes[0].toData();
      record.connections[0].id = 77;
      record.connections[0].plane.origin[0] = 123;
      record.conn_mask[0] = -1;
      expect(copy.attributes[0].toData().conn_mask[0]).not.toBe(-1);
    }
    compare(records(source), reference.part_paths.source);
  });
  it('preserves unknown envelope, connection, plane and value metadata independently', () => {
    const data = clone(corpus.attributes[0]);
    data.vendor = { nested: [1] };
    data.connections[0].vendor = { nested: [2] };
    data.connections[0].plane.vendor = { nested: [3] };
    data.values[0].vendor = { nested: [4] };
    const source = new Part('A', base().geo, [], base().collider, [Attribute.fromData(data)]);
    const copy = source.copy().transform(transforms[0]).attributes[0].toData();
    expect(copy).toEqual(data);
    copy.vendor.nested[0] = 8;
    copy.connections[0].vendor.nested[0] = 8;
    copy.connections[0].plane.vendor.nested[0] = 8;
    expect(source.attributes[0].toData()).toEqual(data);
  });
});
describe('geometric free slots', () => {
  for (const spec of corpus.cases) {
    if (spec.id === 'empty_mesh') continue;
    it(`${spec.id}: matches GH geometry without changing state`, () => {
      const a = make(spec);
      const before = a.aggregatedParts.map((p) => p.toData());
      const p = a.aggregatedParts[0];
      expect(a.checkBlockedConnections(p)).toEqual(reference.cases[spec.id].free);
      expect(a.aggregatedParts.map((p) => p.toData())).toEqual(before);
      expect(reference.cases[spec.id].query_unchanged).toBe(true);
    });
  }
  for (const full of [true, false]) {
    for (const id of [
      'alone',
      'blocked0',
      'blocked02',
      'all_blocked',
      'blocked0_pose0',
      'blocked02_pose1',
    ]) {
      it(`${id}: full=${full} aggregation import preserves masks, placed attributes and free slots`, () => {
        const a = make(corpus.cases.find((s) => s.id === id));
        // Include independent bases for Light geometry recovery.
        a.parts = Object.fromEntries(a.aggregatedParts.map((p) => [p.name, p.copy()]));
        // Root base is the original definition; blockers use their unposed local shapes.
        a.parts.A = base();
        for (const spec of corpus.cases.find((s) => s.id === id).blockers.entries()) {
          const [i, b] = spec;
          const mesh = meshFromData(corpus.meshes[b.mesh]);
          mesh.position.fromArray(b.offset);
          a.parts['obstacle' + i] = new Part(
            'obstacle' + i,
            mesh,
            [],
            new Collider([]),
            [],
            100,
            i + 1
          );
        }
        const raw = a.toData(full);
        const loaded = Aggregation.fromData(raw);
        const free = reference.cases[id].free;
        expect(loaded.checkBlockedConnections(loaded.aggregatedParts[0])).toEqual(free);
        expect(records(loaded.aggregatedParts[0])).toEqual(records(a.aggregatedParts[0]));
        const again = Aggregation.fromData(loaded.toData(full));
        expect(records(again.aggregatedParts[0])).toEqual(records(a.aggregatedParts[0]));
        expect(again.checkBlockedConnections(again.aggregatedParts[0])).toEqual(free);
      });
    }
  }
  it('queries geometry independently of active_connections, collider, mode and occupancy graph', () => {
    const a = make(corpus.cases.find((s) => s.id === 'blocked0'));
    a.mode = 1;
    a.aggregatedParts[0].activeConnections = [];
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([1, 2]);
    const free = make(corpus.cases[0]);
    free.aggregatedParts[0].activeConnections = [];
    expect(free.checkBlockedConnections(free.aggregatedParts[0])).toEqual([0, 1, 2]);
  });
  it('transforms Smart values in real manual docking, preserving stored slot frames and the base', () => {
    const attribute = clone(corpus.attributes.find((a) => a.name === 'typed_point'));
    const p = Part.fromData({ ...clone(dockingCorpus.parts[0]), attributes: [attribute] });
    const a = new Aggregation('dock-smart', [p], api.generateRules({ parts: [p] }).value, 42);
    a.placeFirstPart('A');
    const result = a.placePartAtConnection(0, 0, 'A', 1);
    expect(result.value !== null).toBe(true);
    expect(result.value.attributes[0].values[0].value).toEqual([3, 2, 3]);
    compare(result.value.attributes[0].toData().connections, attribute.connections);
    compare(records(a.parts.A), [attribute]);
  });
  it('recovers missing legacy Light attributes once and retains explicit empty arrays', () => {
    const b = base();
    const p = b.transform(transforms[0]);
    const raw = p.toData(false, false);
    compare(records(Part.fromData(raw, b)), reference.part_paths.placed);
    raw.attributes = [];
    expect(Part.fromData(raw, b).attributes).toEqual([]);
  });
  it('returns slot indices rather than noncontiguous Connection IDs', () => {
    const a = make(corpus.cases[0]);
    a.aggregatedParts[0].connections.forEach((c, i) => {
      c.id = 99 + i;
    });
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([0, 1, 2]);
  });
  it('does not reproduce GH empty-mesh false blocking and supports non-mesh queries', () => {
    const a = make(corpus.cases.find((s) => s.id === 'empty_mesh'));
    expect(reference.cases.empty_mesh.free).toEqual([]);
    expect(() => a.checkBlockedConnections(a.aggregatedParts[0])).toThrow(/empty mesh/);
    expect(a.checkBlockedConnections(a.aggregatedParts[0], true)).toEqual([0, 1, 2]);
    expect(a.checkBlockedConnections(a.aggregatedParts[0], false, new api.Graph())).toEqual([
      0, 1, 2,
    ]);
  });
  it('rejects invalid tolerances', () => {
    const a = make(corpus.cases[0]);
    for (const tolerance of [-1, NaN, Infinity, '0.002']) {
      expect(() => a.checkBlockedConnections(a.aggregatedParts[0], false, null, tolerance)).toThrow(
        /tolerance/
      );
    }
    expect(a.checkBlockedConnections(a.aggregatedParts[0], false, null, 0)).toEqual([0, 1, 2]);
  });
});
describe('surface adapter ownership and model coordinates', () => {
  it('invalidates private caches for changed local pose and marked buffers, preserving the source BVH/index', () => {
    const a = make(corpus.cases.find((s) => s.id === 'blocked0'));
    const mesh = a.aggregatedParts[1].geo;
    const geometry = mesh.geometry;
    const sentinel = { caller: true };
    geometry.boundsTree = sentinel;
    const indices = Array.from(geometry.index.array);
    const positions = Array.from(geometry.attributes.position.array);
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([1, 2]);
    mesh.position.x = 10;
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([0, 1, 2]);
    mesh.position.x = 0;
    const attr = geometry.attributes.position;
    for (let i = 0; i < attr.count; i++) attr.setX(i, attr.getX(i) + 4);
    attr.needsUpdate = true;
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([0, 2]);
    expect(geometry.boundsTree).toBe(sentinel);
    expect(Array.from(geometry.index.array)).toEqual(indices);
    expect(geometry.attributes.position.array[0]).toBe(positions[0] + 4);
  });
  it('ignores scene parents and render visibility/material sides; nonindexed surfaces work', () => {
    const a = make(corpus.cases.find((s) => s.id === 'blocked0'));
    const mesh = a.aggregatedParts[1].geo;
    const group = new Group();
    group.position.set(100, 100, 100);
    group.add(mesh);
    group.updateMatrixWorld(true);
    mesh.visible = false;
    mesh.geometry = mesh.geometry.toNonIndexed();
    mesh.geometry.setDrawRange(0, 0);
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([1, 2]);
  });
  it('keeps double point coordinates distinct at the strict tolerance boundary', () => {
    const a = make(corpus.cases.find((s) => s.id === 'blocked0'));
    const p = a.aggregatedParts[0];
    p.connections[0].plane.origin.z = 0.002;
    expect(a.checkBlockedConnections(p)).toEqual([0, 1, 2]);
    p.connections[0].plane.origin.z = 0.002 - 1e-10;
    expect(a.checkBlockedConnections(p)).toEqual([1, 2]);
  });
  it('handles matrixAutoUpdate=false without mutating mesh transforms or source buffers', () => {
    const a = make(corpus.cases.find((s) => s.id === 'blocked0'));
    const mesh = a.aggregatedParts[1].geo;
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 0, 1, 0], 3)
    );
    mesh.geometry = geometry;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeTranslation(4, 0, 0);
    expect(a.checkBlockedConnections(a.aggregatedParts[0])).toEqual([0, 2]);
    expect(mesh.matrix.elements[12]).toBe(4);
    expect(mesh.geometry.attributes.position.getX(0)).toBe(-1);
    expect(mesh).toBeInstanceOf(Mesh);
  });
  it('does not expose the internal distance adapter or storage helpers', () => {
    expect(api).not.toHaveProperty('distanceToMesh');
    expect(api).not.toHaveProperty('copyAttributes');
    expect(api).not.toHaveProperty('transformAttributes');
  });
});
if (process.env.WASP_SMART_OUTPUT) {
  const source = base();
  const exports = {};
  for (const [key, p] of [
    ['placed', source.transform(transforms[0])],
    ['chained', source.transform(transforms[0]).transform(transforms[1])],
  ]) {
    exports[key] = { base: source.toData(), full: p.toData(), light: p.toData(false) };
  }
  writeFileSync(
    process.env.WASP_SMART_OUTPUT,
    JSON.stringify({ part_exports: exports }, null, 2) + '\n'
  );
}
