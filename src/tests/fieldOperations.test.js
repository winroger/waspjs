/** Checked Field workflows, ownership and integration; no new native GH measurement. */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  Aggregation,
  Field,
  Part,
  PartCatalog,
  Plane,
  Rule,
  createFieldGrid,
  createField,
  orientField,
  meshToData,
} from '../index.js';
import reference from './fixtures/gh-field-reference.json';
const world = () =>
  new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
const codes = (result) => result.diagnostics.map((d) => d.code);
function boundary(min = [0, 0, 0], max = [2, 1, 1], plane = world()) {
  const points = [min, max, [min[0], max[1], max[2]]].flatMap((xyz) =>
    plane.origin
      .clone()
      .addScaledVector(plane.xAxis, xyz[0])
      .addScaledVector(plane.yAxis, xyz[1])
      .addScaledVector(plane.zAxis, xyz[2])
      .toArray()
  );
  const geometry = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.BufferAttribute(new Float64Array(points), 3)
  );
  return new THREE.Mesh(geometry);
}
const grid = () => createFieldGrid({ boundaries: [boundary()], resolution: 1 }).value;
function populated() {
  const g = grid();
  return createField({ grid: g, values: g.pts.map((_, i) => i - 4), name: 'gradient' }).value;
}
function close(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 8));
}
describe('oriented scalar grid creation', () => {
  it('creates an independent X-fastest grid from combined local mesh bounds', () => {
    const mesh = boundary();
    mesh.position.set(-3, 2, 4);
    const parent = new THREE.Group();
    parent.position.set(100, 100, 100);
    parent.add(mesh);
    const other = boundary([0, 0, 0], [1, 1, 1]);
    other.position.set(-1, 2, 4);
    const snapshot = meshToData(mesh),
      matrix = mesh.matrix.clone();
    const result = createFieldGrid({ boundaries: [mesh, other], resolution: 1 });
    expect(result.diagnostics).toEqual([]);
    const f = result.value;
    expect(f.returnCountVec()).toEqual([4, 2, 2]);
    expect(f.name).toBeNull();
    expect(f.returnValuesList()).toEqual([]);
    expect(f.returnPtsList().slice(0, 5)).toEqual([
      [-3, 2, 4],
      [-2, 2, 4],
      [-1, 2, 4],
      [0, 2, 4],
      [-3, 3, 4],
    ]);
    expect(f.pts.at(-1).toArray()).toEqual([0, 3, 5]);
    expect(meshToData(mesh)).toEqual(snapshot);
    expect(mesh.matrix).toEqual(matrix);
    expect(f.boundaries[0].geometry).not.toBe(mesh.geometry);
    expect(f.boundaries[0].material).toBe(mesh.material);
    f.boundaries[0].geometry.attributes.position.setX(0, 99);
    expect(meshToData(mesh)).toEqual(snapshot);
  });
  it('uses an arbitrary rotated frame and moves the origin to its minimum corner', () => {
    const frame = world().applyMatrix4onPlane(
      new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 2, 3).normalize(), 0.7)
    );
    frame.origin.set(7, -3, 2);
    const snapshot = frame.toData();
    const f = createFieldGrid({
      boundaries: [boundary([-2, 1, 3], [0, 2, 4], frame)],
      resolution: 1,
      plane: frame,
    }).value;
    expect(f.returnCountVec()).toEqual([3, 2, 2]);
    const origin = frame.origin
      .clone()
      .addScaledVector(frame.xAxis, -2)
      .addScaledVector(frame.yAxis, 1)
      .addScaledVector(frame.zAxis, 3);
    close(f.plane.origin.toArray(), origin.toArray());
    close(f.pts[1].clone().sub(f.pts[0]).toArray(), frame.xAxis.toArray());
    expect(frame.toData()).toEqual(snapshot);
  });
  it('uses GH oriented-X/10 spacing with a contextual warning', () => {
    const result = createFieldGrid({
      boundaries: [boundary([0, 0, 0], [10, 0, 0])],
      plane: null,
      resolution: null,
    });
    expect(result.value.resolution).toBe(1);
    expect(result.value.returnCountVec()).toEqual([11, 1, 1]);
    expect(codes(result)).toEqual(['default_resolution']);
    expect(result.diagnostics[0]).toMatchObject({ severity: 'warning', path: 'resolution' });
  });
  it('extends a nonintegral span to its next grid node', () => {
    const f = createFieldGrid({
      boundaries: [boundary([0, 0, 0], [2.01, 1, 0])],
      resolution: 1,
    }).value;
    expect(f.returnCountVec()).toEqual([4, 2, 1]);
    expect(f.pts.at(-1).toArray()).toEqual([3, 1, 0]);
  });
  it.each([
    [0, 0, 0],
    [0, 2, 0],
    [2, 0, 0],
  ])('supports explicit spacing on degenerate bounds %j', (x, y, z) => {
    const result = createFieldGrid({ boundaries: [boundary([0, 0, 0], [x, y, z])], resolution: 1 });
    expect(result.value.returnCountVec()).toEqual([x + 1, y + 1, z + 1]);
  });
  it('requires explicit spacing when default X extent is zero', () => {
    const result = createFieldGrid({ boundaries: [boundary([0, 0, 0], [0, 2, 3])] });
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('invalid_bounds');
  });
  it.each([0, -1, NaN, Infinity, '1'])('rejects invalid spacing %s', (resolution) => {
    const result = createFieldGrid({ boundaries: [boundary()], resolution });
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('invalid_resolution');
  });
  it('checks caps/unsafe products before allocating or cloning geometry', () => {
    const mesh = boundary([0, 0, 0], [1000000, 0, 0]);
    const clone = vi.spyOn(mesh, 'clone');
    expect(codes(createFieldGrid({ boundaries: [mesh], resolution: 1 }))).toContain(
      'sample_limit_exceeded'
    );
    expect(codes(createFieldGrid({ boundaries: [mesh], resolution: 1e-100 }))).toContain(
      'invalid_grid'
    );
    expect(clone).not.toHaveBeenCalled();
    expect(
      createFieldGrid({ boundaries: [boundary()], resolution: 1, maxSamples: 12 }).value.pts
    ).toHaveLength(12);
    expect(
      codes(createFieldGrid({ boundaries: [boundary()], resolution: 1, maxSamples: 11 }))
    ).toContain('sample_limit_exceeded');
  });
  it.each([0, -1, 1.2, Infinity, null, 0x100000000])(
    'rejects invalid sample limit %s',
    (maxSamples) => {
      expect(
        codes(createFieldGrid({ boundaries: [boundary()], resolution: 1, maxSamples }))
      ).toContain('invalid_sample_limit');
    }
  );
  it('rejects missing/empty/nonfinite/invalid boundary geometry without source changes', () => {
    const bad = boundary();
    bad.geometry.attributes.position.setX(0, NaN);
    const indexed = boundary();
    indexed.geometry.setIndex([0, 1, 9]);
    for (const boundaries of [undefined, [], [new THREE.Mesh()], [bad], [indexed], new Array(1)]) {
      expect(createFieldGrid({ boundaries, resolution: 1 }).value).toBeNull();
    }
    expect(Number.isNaN(bad.geometry.attributes.position.getX(0))).toBe(true);
  });
  it('rejects nonfinite bounds computed from finite geometry/frames', () => {
    const frame = world();
    frame.origin.x = -1e308;
    const mesh = boundary([1e308, 0, 0], [1.7e308, 1, 1]);
    const result = createFieldGrid({ boundaries: [mesh], plane: frame, resolution: 1e308 });
    expect(result.value).toBeNull();
    expect(codes(result)).toContain('invalid_bounds');
  });
});
describe('scalar population and checked runtime templates', () => {
  it('preserves baked zeros, metadata and independent geometry/value ownership', () => {
    const g = grid();
    g._extraData = { vendor: { samples: [7] } };
    const values = g.pts.map((_, i) => (i % 2 ? 0 : -i));
    const before = g.toData();
    const result = createField({ grid: g, values, name: null });
    expect(result.value.name).toBe('field');
    expect(codes(result)).toEqual(['boundaries_not_remasked']);
    const f = result.value;
    expect(f.returnValuesList()).toEqual(values);
    expect(g.toData()).toEqual(before);
    values[0] = 99;
    f.pts[0].x = 99;
    f.plane.origin.y = 99;
    f._extraData.vendor.samples[0] = 99;
    f.boundaries[0].geometry.attributes.position.setY(0, 99);
    expect(f.returnValuesList()[0]).not.toBe(99);
    expect(g.toData()).toEqual(before);
  });
  it('replaces populated templates without changing their samples', () => {
    const source = populated(),
      before = source.toData();
    const result = createField({ grid: source, values: source.pts.map(() => -1) });
    expect(result.value.returnValuesList()).toEqual(Array(12).fill(-1));
    expect(source.toData()).toEqual(before);
  });
  it('has no boundary warning for boundary-free grids', () => {
    const g = grid();
    g.boundaries = [];
    expect(createField({ grid: g, values: Array(12).fill(0) }).diagnostics).toEqual([]);
  });
  it.each(['bad name', 'bad_name', 'bad|name', '', 1])('checks new names %s', (name) => {
    expect(codes(createField({ grid: grid(), values: Array(12).fill(1), name }))).toContain(
      'invalid_name'
    );
  });
  it('rejects tensors, sparse/nonfinite/mismatched samples and remasking atomically', () => {
    const g = grid(),
      before = g.toData();
    for (const values of [
      [],
      [1],
      Array(12).fill(NaN),
      Array(12).fill(Infinity),
      Array(12).fill([1, 2, 3]),
      new Array(12),
    ]) {
      expect(createField({ grid: g, values }).value).toBeNull();
    }
    for (const useBoundaries of [true, null, 'false']) {
      expect(createField({ grid: g, values: Array(12).fill(1), useBoundaries }).value).toBeNull();
    }
    expect(g.toData()).toEqual(before);
  });
  it('checks mutable template geometry/frame/grid/nesting/metadata anew on each call', () => {
    for (const mutate of [
      (f) => {
        f.pts[1].x += 1;
      },
      (f) => {
        f.pts[0] = f.pts[0].toArray();
      },
      (f) => {
        f.plane.xAxis.multiplyScalar(2);
      },
      (f) => {
        f.isTensorField = true;
      },
      (f) => {
        f.xCount = 0;
      },
      (f) => {
        f.vals = [Array(12).fill(1)];
      },
      (f) => {
        f.boundaries[0].geometry.setIndex([0, 1, 9]);
      },
      (f) => {
        f._extraData = { bad: Infinity };
      },
    ]) {
      const f = populated();
      mutate(f);
      const clone = vi.spyOn(f, 'copy');
      expect(createField({ grid: f, values: Array(12).fill(0) }).value).toBeNull();
      expect(clone).not.toHaveBeenCalled();
    }
  });
  it('enforces the copy budget before scanning/copying large templates', () => {
    const f = grid(),
      copy = vi.spyOn(f, 'copy');
    expect(codes(createField({ grid: f, values: Array(12).fill(1), maxSamples: 11 }))).toContain(
      'sample_limit_exceeded'
    );
    expect(copy).not.toHaveBeenCalled();
  });
  it('returns contextual diagnostics for malformed options and raw transport inputs', () => {
    for (const operation of [createFieldGrid, createField, orientField]) {
      for (const options of [undefined, null, [], 1]) expect(operation(options).value).toBeNull();
      expect(codes(operation({ unsupported: true }))).toContain('unsupported_option');
    }
    expect(codes(createField({ grid: grid().toData(), values: Array(12).fill(1) }))).toContain(
      'invalid_field'
    );
    const result = createField({ grid: grid(), values: Array(12).fill(1), name: '' });
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      path: 'name',
      message: expect.any(String),
    });
  });
  it('keeps runtime copy off the transport path and preserves Float64/material identity', () => {
    const f = grid();
    f.boundaries[0].geometry.attributes.position.setX(0, 1 / 3);
    const serialize = vi.spyOn(f, 'toData');
    const copy = f.copy();
    expect(serialize).not.toHaveBeenCalled();
    expect(copy.boundaries[0].geometry.attributes.position.getX(0)).toBe(1 / 3);
    expect(copy.boundaries[0].material).toBe(f.boundaries[0].material);
  });
  it('rejects sparse scalar replacement without modifying prior values/revision', () => {
    const f = populated(),
      before = f.toData(),
      revision = f.revision;
    expect(() => f.setValues(new Array(12))).toThrow(/finite scalar/);
    expect(f.revision).toBe(revision);
    expect(f.toData()).toEqual(before);
  });
});
describe('frame orientation and existing growth lifecycle', () => {
  it('maps arbitrary source/target frames, retaining samples, boundary pose and metadata', () => {
    const f = populated();
    f._extraData = { vendor: [1] };
    const before = f.toData();
    const target = world().applyMatrix4onPlane(
      new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 2, -1).normalize(), 2.1)
    );
    target.origin.set(7, -5, 3);
    const result = orientField({ field: f, targetPlane: target });
    expect(result.diagnostics).toEqual([]);
    const moved = result.value;
    close(moved.plane.origin.toArray(), target.origin.toArray());
    close(moved.plane.xAxis.toArray(), target.xAxis.toArray());
    expect(moved.returnValuesList()).toEqual(f.returnValuesList());
    moved.pts.forEach((p, i) => expect(moved.returnPtVal(p)).toBe(f.returnValuesList()[i]));
    const back = orientField({ field: moved, targetPlane: f.plane }).value;
    back.pts.forEach((p, i) => close(p.toArray(), f.pts[i].toArray()));
    meshToData(back.boundaries[0]).vertices.forEach((p, i) =>
      close(p, meshToData(f.boundaries[0]).vertices[i])
    );
    moved._extraData.vendor.push(2);
    expect(f.toData()).toEqual(before);
  });
  it('orients empty grids and rejects invalid target frames/budgets before transforming', () => {
    const f = grid();
    expect(orientField({ field: f, targetPlane: world() }).value.returnValuesList()).toEqual([]);
    const reflected = world();
    reflected.yAxis.negate();
    const transform = vi.spyOn(f, 'transform');
    for (const targetPlane of [null, world().toData(), reflected])
      expect(orientField({ field: f, targetPlane }).value).toBeNull();
    expect(orientField({ field: f, targetPlane: world(), maxSamples: 11 }).value).toBeNull();
    expect(transform).not.toHaveBeenCalled();
  });
  it('does not return a model when finite inputs overflow during orientation', () => {
    const f = new Field(
      'large',
      [new THREE.Vector3(), new THREE.Vector3(1e307, 0, 0)],
      [2, 1, 1],
      1e307,
      world(),
      [1, 2]
    );
    const target = world();
    target.origin.x = 1.79e308;
    expect(orientField({ field: f, targetPlane: target }).value).toBeNull();
    expect(f.pts[0].x).toBe(0);
  });
  it('replays existing native grid samples through authoring/population/transport', () => {
    for (const measured of Object.values(reference.cases)) {
      const imported = Field.fromData(measured.data),
        frame = imported.plane;
      const end = imported.returnCountVec().map((n) => (n - 1) * imported.resolution);
      const g = createFieldGrid({
        boundaries: [boundary([0, 0, 0], end, frame)],
        plane: frame,
        resolution: imported.resolution,
      }).value;
      const f = createField({
        grid: g,
        name: imported.name,
        values: imported.returnValuesList(),
      }).value;
      expect(f.returnCountVec()).toEqual(imported.returnCountVec());
      const restored = Field.fromData(JSON.parse(JSON.stringify(f.toData())));
      restored.pts.forEach((p, i) =>
        expect(restored.returnPtVal(p)).toBe(imported.returnValuesList()[i])
      );
    }
  });
  it('uses authored named channels with existing Mode-0 growth and Full/Light continuation', () => {
    const native = Field.fromData(reference.growth.field);
    const left = createField({
      grid: native,
      name: 'left',
      values: native.returnValuesList(),
    }).value;
    const right = createField({
      grid: native,
      name: 'right',
      values: native.returnValuesList().map((v) => -v),
    }).value;
    const base = Part.fromData(reference.growth.base);
    base.field = 'right';
    const rules = reference.growth.rules.map(Rule.fromData);
    const a = new Aggregation('authored', [base], rules, 42, 0, null, [left, right]);
    expect(a.aggregateField(2).value.completed).toBe(true);
    close(a.getParts()[0].center.toArray(), [0, 0, 0]);
    for (const full of [true, false]) {
      const b = Aggregation.fromData(JSON.parse(JSON.stringify(a.toData(full))));
      expect(b.getFields().map((f) => f.name)).toEqual(['left', 'right']);
      expect(b.aggregateField(1).value.completed).toBe(true);
    }
    expect(() => new Aggregation('no', [base], rules, 42, 1, null, [left])).toThrow(/mode 0/);
    expect(
      () => new Aggregation('no', [base], rules, 42, 0, new PartCatalog(['Block'], [2]), [left])
    ).toThrow(/inventory/);
  });
});
