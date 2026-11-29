/** WaspJS tests — Collider surface, line and placement checks against GH-Wasp. */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import {
  Aggregation,
  Collider,
  Connection,
  Part,
  Rule,
  checkMeshesIntersection,
  meshFromData,
  meshToData,
} from '../index.js';
import corpus from './fixtures/gh-collider-cases.json';
import reference from './fixtures/gh-collider-reference.json';
import lineCorpus from './fixtures/gh-line-dimension-cases.json';
import lineReference from './fixtures/gh-line-reference.json';
import { clone, expectNumeric, matrixFromRows } from './helpers/data.js';
import { assemblyState, boxAssembly } from './helpers/aggregations.js';

function mesh(key, rows) {
  const result = meshFromData(corpus.meshes[key]);
  if (rows) result.applyMatrix4(matrixFromRows(rows));
  return result;
}

function collider(spec) {
  const connections = reference.transform_paths.source.connections;
  return new Collider(
    spec.own.map((key) => mesh(key)),
    spec.multiple,
    spec.check_all,
    connections.slice(0, spec.connections).map((data) => Connection.fromData(data)),
    [...spec.valid]
  );
}

const obstacles = (spec) =>
  spec.obstacles.map((keys) => ({ collider: new Collider(keys.map((key) => mesh(key))) }));

function placementCase(spec) {
  const parts = reference.placements[spec.id].bases.map((data) => Part.fromData(clone(data)));
  const aggregation = new Aggregation('collider', parts, [new Rule('A', 0, 'B', 0)], 42);
  aggregation.collisionCheck = spec.coll_check;
  expect(aggregation.placeFirstPart('A').value).not.toBeNull();
  return aggregation;
}

/** Collider record without the derived plane Z axis that GH does not transport. */
function transport(value) {
  const data = value.toData();
  for (const connection of data.connections) delete connection.plane.zaxis;
  return data;
}

const surfaceCase = (id) => placementCase(corpus.placements.find((spec) => spec.id === id));
const observations = {
  pairs: {},
  colliders: {},
  placements: {},
  part_exports: {},
  transform_paths: {},
};

// Optional second leg: native GH readers check the JS observations.
afterAll(() => {
  if (process.env.WASP_COLLIDER_OUTPUT)
    writeFileSync(process.env.WASP_COLLIDER_OUTPUT, JSON.stringify(observations, null, 2) + '\n');
});

describe('Collider surface checks against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(corpus.pairs.filter((pair) => pair.diagnostic_only)).toHaveLength(1);
  });

  it.each(corpus.pairs.filter((pair) => !pair.diagnostic_only).map((spec) => [spec.id, spec]))(
    '%s: matches GH without changing the meshes',
    (id, spec) => {
      const a = mesh(spec.a, spec.matrixA);
      const b = mesh(spec.b, spec.matrixB);
      const before = [meshToData(a), meshToData(b)];
      const own = new Collider([a]);
      const parts = [{ collider: new Collider([b]) }];
      const actual = {
        with_parts: own.checkCollisionsWithParts(parts),
        by_id: own.checkCollisionsById(parts, [0]),
        utility: checkMeshesIntersection(a, b),
      };
      expect(actual.with_parts).toBe(reference.pairs[id].with_parts);
      expect(actual.by_id).toBe(reference.pairs[id].by_id);
      expect(actual.utility).toBe(actual.with_parts);
      // GH-Wasp difference: the native tilted-coplanar query is asymmetric;
      // the JS surface predicate stays symmetric rather than copy that defect.
      expect(checkMeshesIntersection(b, a)).toBe(
        spec.reverse_difference ? reference.pairs[id].with_parts : reference.pairs[id].reverse
      );
      if (spec.reverse_difference) expect(reference.pairs[id].reverse).toBe(true);
      expect([meshToData(a), meshToData(b)]).toEqual(before);
      expect(a.geometry.boundsTree).toBeUndefined();
      observations.pairs[id] = actual;
    }
  );

  it('gives stable results at the precision boundary where GH depends on query history', () => {
    const spec = corpus.pairs.find((pair) => pair.diagnostic_only);
    const recorded = reference.pairs[spec.id];
    expect(new Set(recorded.repeated_counts).size).toBeGreaterThan(1);
    const a = mesh(spec.a, spec.matrixA);
    const b = mesh(spec.b, spec.matrixB);
    const results = Array.from({ length: 4 }, () => checkMeshesIntersection(a, b));
    expect(results).toEqual([false, false, false, false]);
    observations.pairs[spec.id] = {
      diagnostic_only: true,
      js_repeated: results,
      gh_repeated_counts: recorded.repeated_counts,
    };
  });
});

describe('Collider options against GH-Wasp', () => {
  it.each(corpus.colliders.map((spec) => [spec.id, spec]))(
    '%s: flags, selected obstacles and valid geometry indices match GH',
    (id, spec) => {
      const withParts = collider(spec);
      const parts = obstacles(spec);
      const hit = withParts.checkCollisionsWithParts(parts);
      const byId = collider(spec);
      const actual = {
        with_parts: hit,
        valid_after_parts: [...withParts.validConnections],
        by_id: byId.checkCollisionsById(parts, spec.ids),
        valid_after_by_id: [...byId.validConnections],
        faces_count: withParts.facesCount,
        set_connections: withParts.setConnections,
      };
      expect(actual).toEqual(reference.colliders[id]);
      observations.colliders[id] = actual;
    }
  );

  it.each(Object.keys(reference.transform_paths))(
    '%s: copy and transform keep the GH collider payload and options',
    (path) => {
      const source = Collider.fromData(clone(reference.transform_paths.source));
      const before = source.toData();
      const [, connections, valid] = path.split('-');
      const result =
        path === 'source'
          ? source
          : path === 'copied'
            ? source.copy()
            : source.transform(
                matrixFromRows(reference.transform_matrix),
                connections === 'True',
                valid === 'True'
              );
      expectNumeric(transport(result), reference.transform_paths[path]);
      expect(source.toData()).toEqual(before);
      observations.transform_paths[path] = result.toData();
    }
  );

  it('keeps source vertex and connection buffers independent of a transformed copy', () => {
    const source = Collider.fromData(clone(reference.transform_paths.source));
    const moved = source.transform(matrixFromRows(reference.transform_matrix), true, true);
    moved.geometry[0].geometry.attributes.position.setX(0, 999);
    moved.connections[0].plane.origin.x = 999;
    moved.validConnections.push(3);
    expect(source.geometry[0].geometry.attributes.position.getX(0)).toBe(-1);
    expect(source.connections[0].plane.origin.x).toBe(0);
    expect(source.validConnections).toEqual([1]);
  });
});

describe('Collider placement decisions against GH-Wasp', () => {
  for (const spec of corpus.placements) {
    it(`${spec.id}: query, manual and random placement take the GH decision`, () => {
      const expected = reference.placements[spec.id];
      const query = placementCase(spec);
      const before = query.parts.B.toData();
      const count = query.getValidPlacementsForPart('B').length;
      expect(count).toBe(expected.query_count);
      expect(query.parts.B.toData()).toEqual(before);
      expect(query.aggregatedParts).toHaveLength(1);
      const manual = placementCase(spec);
      const result = manual.placePartAtConnection(0, 0, 'B', 0);
      expect(result.value !== null).toBe(!expected.blocked);
      expect(manual.graph.getEdges()).toHaveLength(result.value !== null ? 1 : 0);
      const random = placementCase(spec);
      const placed = random.addPartToAggregation().value !== null;
      expect(placed).toBe(expected.random_placed);
      expect(random.aggregatedParts).toHaveLength(placed ? 2 : 1);
      observations.placements[spec.id] = {
        query_count: count,
        manual_placed: result.value !== null,
        random_placed: placed,
      };
      if (result.value !== null)
        observations.part_exports[spec.id] = {
          base: manual.parts.B.toData(),
          full: result.value.toData(),
          light: result.value.toData(false),
        };
    });

    it.each([true, false])(`${spec.id}: imported colliders keep the decision (Full=%s)`, (full) => {
      const aggregation = placementCase(spec);
      const restored = Aggregation.fromData(clone(aggregation.toData(full)));
      expect(restored.parts.B.collider.multiple).toBe(spec.multiple);
      expect(restored.placePartAtConnection(0, 0, 'B', 0).value !== null).toBe(
        !reference.placements[spec.id].blocked
      );
      expectNumeric(restored.parts.B.collider.toData(), aggregation.parts.B.collider.toData());
    });
  }

  it('falls back to the display mesh for an empty simple collider, without shrinking it', () => {
    const aggregation = surfaceCase('surface_overlap');
    const candidate = aggregation.parts.B.copy();
    candidate.collider = new Collider([]);
    candidate.geo = mesh('unit');
    expect(aggregation._checkCollision(candidate)).toBe(true);
    candidate.geo = mesh('touch_face');
    aggregation.aggregatedParts[0].collider = new Collider([mesh('unit')]);
    expect(aggregation._checkCollision(candidate)).toBe(false);
    // A real thin overlap remains a collision instead of being shrunk away.
    candidate.geo = mesh('penetrate_1e-06');
    expect(aggregation._checkCollision(candidate)).toBe(true);
  });

  it('checks surfaces only, so a contained collider passes, and skips checks for coll_check=false', () => {
    const aggregation = surfaceCase('surface_overlap');
    aggregation.aggregatedParts[0].geo = mesh('unit');
    aggregation.aggregatedParts[0].collider = new Collider([mesh('unit')]);
    const candidate = aggregation.parts.B.copy();
    candidate.geo = mesh('contained');
    candidate.collider = new Collider([mesh('contained')]);
    aggregation.aggregatedParts[0].center.set(0, 0, 0);
    candidate.center.set(0, 0, 0);
    expect(aggregation._checkCollision(candidate)).toBe(false);
    candidate.collider = new Collider([mesh('overlap')]);
    aggregation.collisionCheck = false;
    expect(aggregation._checkCollision(candidate)).toBe(false);
  });

  it('does not use the display-mesh radius to discard a distant explicit collider', () => {
    const aggregation = surfaceCase('surface_overlap');
    aggregation.parts.B.dim = 0.001;
    aggregation.aggregatedParts[0].dim = 0.001;
    expect(aggregation._checkCollision(aggregation.parts.B)).toBe(true);
  });
});

describe('checkMeshesIntersection model coordinates', () => {
  it('uses local placement and ignores scene-parent presentation transforms', () => {
    const a = mesh('unit');
    const parent = new THREE.Group();
    parent.position.set(100, 200, 300);
    parent.add(a);
    parent.updateMatrixWorld(true);
    const before = a.matrixWorld.toArray();
    expect(checkMeshesIntersection(a, mesh('overlap'))).toBe(true);
    expect(a.matrixWorld.toArray()).toEqual(before);
  });

  it('includes pending TRS and manual matrices without updating source matrices', () => {
    const a = mesh('unit');
    const b = mesh('overlap');
    a.position.x = 100;
    const old = a.matrix.toArray();
    expect(checkMeshesIntersection(a, b)).toBe(false);
    expect(a.matrix.toArray()).toEqual(old);
    a.matrixAutoUpdate = false;
    a.matrix.identity();
    expect(checkMeshesIntersection(a, b)).toBe(true);
    a.matrix.makeTranslation(100, 0, 0);
    expect(checkMeshesIntersection(a, b)).toBe(false);
  });

  it('rebuilds after versioned position edits without touching source indices or BVHs', () => {
    const a = mesh('unit');
    const b = mesh('overlap');
    const indices = Array.from(a.geometry.index.array);
    const sentinel = { owner: 'user' };
    a.geometry.boundsTree = sentinel;
    expect(checkMeshesIntersection(a, b)).toBe(true);
    a.geometry.translate(100, 0, 0);
    expect(checkMeshesIntersection(a, b)).toBe(false);
    expect(a.geometry.boundsTree).toBe(sentinel);
    expect(Array.from(a.geometry.index.array)).toEqual(indices);
  });

  it('rebuilds after replacing the geometry, its position attribute or its index', () => {
    const a = mesh('unit');
    const b = mesh('overlap');
    expect(checkMeshesIntersection(a, b)).toBe(true);
    a.geometry.setAttribute('position', mesh('separated').geometry.getAttribute('position'));
    expect(checkMeshesIntersection(a, b)).toBe(false);
    a.geometry = mesh('unit').geometry;
    expect(checkMeshesIntersection(a, b)).toBe(true);
    a.geometry.setIndex([]);
    expect(checkMeshesIntersection(a, b)).toBe(false);
  });

  it('rebuilds when a shared interleaved position buffer changes', () => {
    const a = mesh('unit');
    const b = mesh('overlap');
    const data = new THREE.InterleavedBuffer(a.geometry.attributes.position.array.slice(), 3);
    const position = new THREE.InterleavedBufferAttribute(data, 3, 0);
    a.geometry.setAttribute('position', position);
    expect(checkMeshesIntersection(a, b)).toBe(true);
    for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 100);
    position.needsUpdate = true;
    expect(checkMeshesIntersection(a, b)).toBe(false);
  });

  it('checks non-indexed geometry and counts all triangles regardless of draw range', () => {
    const a = mesh('unit');
    a.geometry = a.geometry.toNonIndexed();
    a.geometry.setDrawRange(0, 0);
    expect(new Collider([a]).facesCount).toBe(12);
    expect(checkMeshesIntersection(a, mesh('overlap'))).toBe(true);
    expect(a.geometry.index).toBeNull();
  });
});

describe('Collider.checkIntersectionWithLine against GH-Wasp', () => {
  const pose = new THREE.Matrix4().set(0, -1, 0, 10, 1, 0, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1);
  const line = (spec) =>
    new THREE.Line3(new THREE.Vector3(...spec.start), new THREE.Vector3(...spec.end));
  const lineCollider = (spec) =>
    Collider.fromData({
      geometry: clone(spec.geometry),
      multiple: false,
      check_all: false,
      connections: [],
      valid_connections: [],
    });

  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(lineReference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(lineReference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(lineReference.provenance.source_files_verified).toBe(15);
  });

  const cases = lineCorpus.line_cases.flatMap((spec) =>
    [true, false].flatMap((indexed) =>
      [false, true].map((placed) => [spec.id, indexed, placed, spec])
    )
  );
  it.each(cases)('%s (indexed=%s, placed=%s): matches GH MeshLine', (id, indexed, placed, spec) => {
    const target = lineCollider(spec);
    const segment = line(spec);
    for (const item of target.geometry) {
      expect(item.intersectsLine).toBeUndefined(); // No patched three.js prototypes.
      if (!indexed) item.geometry = item.geometry.toNonIndexed();
      if (placed) item.applyMatrix4(pose);
    }
    if (placed) segment.applyMatrix4(pose);
    expect(target.checkIntersectionWithLine(segment)).toBe(
      lineReference.cases[id][placed ? 'posed_intersects' : 'intersects']
    );
  });

  it('leaves source buffers, caches, mesh matrices and line endpoints untouched', () => {
    const target = lineCollider(lineCorpus.line_cases[0]);
    const item = target.geometry[0];
    const segment = line(lineCorpus.line_cases[0]);
    const position = item.geometry.getAttribute('position');
    const index = item.geometry.index;
    const positions = Array.from(position.array);
    const indices = Array.from(index.array);
    const externalCache = {};
    item.geometry.boundsTree = externalCache;
    const matrix = item.matrix.clone();
    const matrixWorld = item.matrixWorld.clone();
    const before = segment.clone();
    const scene = new THREE.Group();
    scene.position.set(100, 200, 300);
    scene.add(item);
    item.visible = false;
    item.geometry.setDrawRange(0, 0);
    expect(target.checkIntersectionWithLine(segment)).toBe(true);
    expect(item.geometry.getAttribute('position')).toBe(position);
    expect(item.geometry.index).toBe(index);
    expect(Array.from(position.array)).toEqual(positions);
    expect(Array.from(index.array)).toEqual(indices);
    expect(item.geometry.boundsTree).toBe(externalCache);
    expect(item.matrix).toEqual(matrix);
    expect(item.matrixWorld).toEqual(matrixWorld);
    expect(segment).toEqual(before);
  });

  it('follows local pose edits, manual matrices and marked buffer edits', () => {
    const target = lineCollider(lineCorpus.line_cases[0]);
    const item = target.geometry[0];
    const segment = line(lineCorpus.line_cases[0]);
    expect(target.checkIntersectionWithLine(segment)).toBe(true);
    item.position.x = 20;
    expect(target.checkIntersectionWithLine(segment)).toBe(false);
    item.matrixAutoUpdate = false;
    item.matrix.identity();
    expect(target.checkIntersectionWithLine(segment)).toBe(true);
    const position = item.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 20);
    position.needsUpdate = true;
    expect(target.checkIntersectionWithLine(segment)).toBe(false);
  });

  it('accepts any finite start/end shape and rejects malformed or overflowing endpoints', () => {
    const target = lineCollider(lineCorpus.line_cases[0]);
    const endpoints = { start: { x: 0, y: 0, z: -1 }, end: { x: 0, y: 0, z: 1 } };
    expect(target.checkIntersectionWithLine(endpoints)).toBe(true);
    const huge = Number.MAX_VALUE;
    for (const value of [
      null,
      {},
      { start: { x: NaN, y: 0, z: 0 }, end: new THREE.Vector3() },
      new THREE.Line3(new THREE.Vector3(huge, 0, 0), new THREE.Vector3(-huge, 0, 0)),
    ])
      expect(() => target.checkIntersectionWithLine(value)).toThrow(/finite.*start.*end/i);
  });
});

describe('Aggregation.getCollisionReport', () => {
  it('reports colliding primary collider meshes without changing state', () => {
    const assembly = boxAssembly();
    assembly.placeFirstPart('A');
    assembly.placeDetachedPart('A');
    const before = assemblyState(assembly);
    expect(assembly.getCollisionReport()).toEqual([
      { firstId: 0, secondId: 1, firstBlocked: true, secondBlocked: true },
    ]);
    expect(assemblyState(assembly)).toEqual(before);
    const [first, second] = assembly.getParts();
    first.collider.geometry[0].position.x = 10;
    expect(assembly.getCollisionReport()).toEqual([]);
    first.collider.geometry.push(second.collider.geometry[0].clone());
    expect(assembly.getCollisionReport()).toHaveLength(1);
  });

  it('reports directed blocking for multi-variant colliders and keeps validConnections', () => {
    const assembly = boxAssembly();
    assembly.placeFirstPart('A');
    assembly.placeDetachedPart('A');
    const part = assembly.getParts()[0];
    const free = part.geo.clone();
    free.position.x = 10;
    part.collider = new Collider([part.geo, free], true, true, part.connections, [99]);
    const report = assembly.getCollisionReport()[0];
    expect(report.firstBlocked).toBe(false);
    expect(report.secondBlocked).toBe(true);
    expect(part.collider.validConnections).toEqual([99]);
  });
});
