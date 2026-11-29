/** WaspJS tests — Part and AdvancedPart copies, transforms and records against GH-Wasp. */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import {
  Aggregation,
  Attribute,
  Collider,
  Connection,
  Part,
  Rule,
  meshFromData,
} from '../index.js';
import corpus from './fixtures/gh-core-part-cases.json';
import reference from './fixtures/gh-core-part-reference.json';
import advancedCorpus from './fixtures/gh-advanced-part-cases.json';
import advancedReference from './fixtures/gh-advanced-part-reference.json';
import smartReference from './fixtures/gh-smart-attribute-reference.json';
import minimal from './fixtures/minimal-part.json';
import { clone, expectNumeric, matrixFromRows, withoutPlaneZ } from './helpers/data.js';

const fixture = { ...clone(minimal), attributes: clone(corpus.attributes), id: 0 };

function frame(plane) {
  const axes = { origin: plane.origin, xaxis: plane.xAxis, yaxis: plane.yAxis, zaxis: plane.zAxis };
  return Object.fromEntries(Object.entries(axes).map(([key, vector]) => [key, vector.toArray()]));
}

function snapshot(part) {
  return {
    data: part.toData(),
    center: part.center.toArray(),
    frames: part.connections.map((connection) => ({
      plane: frame(connection.plane),
      flip_plane: frame(connection.flipPlane),
    })),
  };
}

function observe(spec) {
  const raw = clone(fixture);
  const inputBefore = clone(raw);
  let base;
  if (spec.construction === 'constructor') {
    const connections = raw.connections.map(
      (item) => new Connection(Connection.fromData(item).plane, item.type, '', 99)
    );
    base = new Part(
      raw.name,
      meshFromData(raw.geometry),
      connections,
      Collider.fromData(raw.collider),
      raw.attributes.map(Attribute.fromData),
      raw.dim,
      raw.id
    );
  } else {
    base = Part.fromData(raw);
  }
  const baseBefore = snapshot(base);
  let placed = spec.copy ? base.copy() : base;
  for (const rows of spec.transforms) placed = placed.transform(matrixFromRows(rows));
  const full = placed.toData();
  const light = placed.toData(false);
  const fullBefore = clone(full);
  const lightBefore = clone(light);
  return {
    placed: snapshot(placed),
    full_roundtrip: snapshot(Part.fromData(full)),
    light_roundtrip: snapshot(Part.fromData(light, base)),
    light_export: light,
    input_unchanged: JSON.stringify(raw) === JSON.stringify(inputBefore),
    base_unchanged: JSON.stringify(snapshot(base)) === JSON.stringify(baseBefore),
    exports_unchanged:
      JSON.stringify(full) === JSON.stringify(fullBefore) &&
      JSON.stringify(light) === JSON.stringify(lightBefore),
  };
}

const observations = {
  provenance: { kind: 'waspjs-core-observation', node: process.version },
  cases: Object.fromEntries(corpus.cases.map((spec) => [spec.id, observe(spec)])),
};
const probeBase = Part.fromData(clone(fixture));
const probeCopy = probeBase.copy();
probeCopy.geo.geometry.getAttribute('position').setXYZ(0, 9, 0, 0);
probeCopy.collider.geometry[0].geometry.getAttribute('position').setXYZ(0, 8, 0, 0);
observations.copy_mutation_probe = {
  base_geometry: probeBase.toData().geometry.vertices,
  base_collider: probeBase.toData().collider.geometry[0].vertices,
};
// Ordinary runs stay read-only; an output path enables the JS -> GH import leg.
if (process.env.WASP_COMPARISON_OUTPUT) {
  writeFileSync(process.env.WASP_COMPARISON_OUTPUT, `${JSON.stringify(observations, null, 2)}\n`);
}

function geometry(record, state = 'placed') {
  const data = record[state].data;
  return { geometry: data.geometry, collider: data.collider.geometry };
}

const facets = {
  geometry: (record) => record.placed.data.geometry,
  collider: (record) => record.placed.data.collider.geometry,
  matrix: (record) => record.placed.data.transform,
  axes: (record) =>
    record.placed.frames.map((item) =>
      Object.fromEntries(
        ['plane', 'flip_plane'].map((key) => [
          key,
          { origin: item[key].origin, xaxis: item[key].xaxis, yaxis: item[key].yaxis },
        ])
      )
    ),
  metadata: (record) =>
    record.placed.data.connections.map(({ id, part, type }) => ({ id, part, type })),
  normals: (record) =>
    record.placed.frames.map((item) => ({
      plane: item.plane.zaxis,
      flip_plane: item.flip_plane.zaxis,
    })),
  center: (record) => record.placed.center,
  attributes: (record) => record.placed.data.attributes,
  fullRoundtrip: (record) => geometry(record, 'full_roundtrip'),
  lightRoundtrip: (record) => geometry(record, 'light_roundtrip'),
  unchanged: (record) => ({
    input: record.input_unchanged,
    base: record.base_unchanged,
    exports: record.exports_unchanged,
  }),
};

describe('Part against GH-Wasp 0.7.003', () => {
  it('replays an executed run of the pinned GH-Wasp core for exactly the shared corpus', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.gh_version).toBe('0.7.003');
    expect(Object.keys(reference.cases).sort()).toEqual(corpus.cases.map((item) => item.id).sort());
  });

  it.each(corpus.cases.flatMap((spec) => Object.keys(facets).map((facet) => [spec.id, facet])))(
    '%s: %s matches GH',
    (id, facet) => {
      expectNumeric(
        facets[facet](observations.cases[id]),
        facets[facet](reference.cases[id]),
        1e-6
      );
    }
  );

  it.each(corpus.cases.flatMap((spec) => [true, false].map((full) => [spec.id, full])))(
    '%s: imports the GH export (Full=%s)',
    (id, full) => {
      const expected = reference.cases[id];
      const input = clone(full ? expected.placed.data : expected.light_export);
      const before = clone(input);
      const restored = Part.fromData(input, Part.fromData(clone(fixture)));
      expectNumeric(geometry({ placed: snapshot(restored) }), geometry(expected), 1e-6);
      expect(input).toEqual(before);
    }
  );

  it('gives a copy its own geometry buffers', () => {
    expectNumeric(observations.copy_mutation_probe, reference.copy_mutation_probe, 1e-6);
  });

  it.each(['translation_then_rotation', 'rotation_then_translation'])(
    '%s: composes without changing a source Part or incoming matrix',
    (id) => {
      let part = Part.fromData(clone(fixture));
      for (const rows of corpus.cases.find((spec) => spec.id === id).transforms) {
        const incoming = matrixFromRows(rows);
        const matrixBefore = incoming.elements.slice();
        const partBefore = snapshot(part);
        const transformed = part.transform(incoming);
        expect(incoming.elements).toEqual(matrixBefore);
        expect(snapshot(part)).toEqual(partBefore);
        part = transformed;
      }
      expectNumeric(snapshot(part).data.transform, reference.cases[id].placed.data.transform, 1e-6);
    }
  );
});

describe('AdvancedPart records against GH-Wasp', () => {
  const transforms = advancedCorpus.transforms.map(matrixFromRows);
  const advancedKeys = ['class_type', 'add_collider', 'adjacency_const', 'sub_parts'];
  const pick = (record) => Object.fromEntries(advancedKeys.map((key) => [key, record[key]]));
  const expectAdvanced = (actual, expected) =>
    expectNumeric(withoutPlaneZ(actual), withoutPlaneZ(expected));

  it.each(
    advancedCorpus.parts.flatMap((spec) => ['placed', 'chained'].map((path) => [spec.id, path]))
  )('%s %s: moves the kept additional collider as GH AdvancedPart.transform does', (id, path) => {
    const source = Part.fromData(clone(advancedReference.parts[id].source.data));
    const before = source.toData();
    let result = source.transform(transforms[0]);
    if (path === 'chained') result = result.transform(transforms[1]);
    expectAdvanced(pick(result.toData()), pick(advancedReference.parts[id][path].data));
    expect(source.toData()).toEqual(before);
  });

  const twins = advancedCorpus.placements.filter(
    (spec) =>
      spec.id.endsWith('-mode1') && advancedReference.placements[spec.id.replace('mode1', 'mode0')]
  );
  it.each(twins.map((spec) => [spec.id, spec]))(
    '%s: places like the GH mode-0 case and moves the kept records',
    (id, spec) => {
      const expected = advancedReference.placements[id.replace('mode1', 'mode0')];
      const bases = advancedReference.placements[id].bases.map((data) =>
        Part.fromData(clone(data))
      );
      const smart = clone(
        smartReference.part_paths.source.find((item) => item.name === 'typed_point')
      );
      bases[1].attributes = [Attribute.fromData(smart)];
      const aggregation = new Aggregation(
        'mode-1',
        bases,
        [new Rule('A', 0, 'B', 0)],
        42,
        spec.mode
      );
      aggregation.collisionCheck = spec.coll_check;
      aggregation.placeFirstPart('A');
      if (spec.posed_root) {
        aggregation.aggregatedParts[0] = Part.fromData(
          clone(advancedReference.placements[id].root)
        );
        aggregation.aggregatedParts[0].resetPart(aggregation.rules);
      }
      const candidates = aggregation.getValidPlacementsForPart('B');
      expect(candidates).toHaveLength(expected.query_count);
      const placed = aggregation.placePartAtConnection(0, 0, 'B', 0).value;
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
      expectAdvanced(
        data.add_collider,
        aggregation.parts.B.transform(transform).toData().add_collider
      );
    }
  );
});
