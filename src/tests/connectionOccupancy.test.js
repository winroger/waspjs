/** WaspJS tests — free connection slots by mesh distance, connection origin or graph. */
import { describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  Vector3,
} from 'three';
import { Aggregation, Collider, Connection, Graph, Part, Plane, meshFromData } from '../index.js';
import corpus from './fixtures/gh-smart-attribute-cases.json';
import reference from './fixtures/gh-smart-attribute-reference.json';
import { clone, matrixFromRows, thrown } from './helpers/data.js';

const transforms = corpus.transforms.map(matrixFromRows);
const smartBase = () => Part.fromData(clone(reference.base));
const records = (part) => part.attributes.map((attribute) => attribute.toData());
const caseSpec = (id) => corpus.cases.find((spec) => spec.id === id);

function obstacle(blocker, i, id = blocker.same_id ? 0 : i + 1) {
  const mesh = meshFromData(corpus.meshes[blocker.mesh]);
  mesh.position.fromArray(blocker.offset);
  return new Part('obstacle' + i, mesh, [], new Collider([]), [], 100, id);
}

/** The GH SmartAttribute base Part with the case's obstacle meshes, optionally posed. */
function meshScene(spec) {
  const part = smartBase();
  if ('connection0_z' in spec) part.connections[0].plane.origin.z = spec.connection0_z;
  let parts = [part, ...spec.blockers.map((blocker, i) => obstacle(blocker, i))];
  if ('pose' in spec) parts = parts.map((item) => item.transform(transforms[spec.pose]));
  const aggregation = new Aggregation('smart', [smartBase()], [], 42);
  aggregation.collisionCheck = false;
  aggregation.aggregatedParts = parts;
  return aggregation;
}

/** A wall Part with connections at the given Y offsets, all facing `normal` along X. */
function wall(id, offsets = [0, 10, 20, 30], normal = 1) {
  const connections = offsets.map(
    (y, index) =>
      new Connection(
        new Plane(new Vector3(0, y, 0), new Vector3(0, 1, 0), new Vector3(normal, 0, 0)),
        `slot-${id}-${index}`,
        `wall-${id}`,
        index
      )
  );
  return new Part(
    `wall-${id}`,
    new Mesh(new BoxGeometry(1, 1, 1)),
    connections,
    new Collider([]),
    [],
    100,
    id
  );
}

function walls(...parts) {
  const aggregation = new Aggregation('contacts', [], [], 1);
  aggregation.aggregatedParts = parts;
  return aggregation;
}

describe('checkBlockedConnections by mesh distance against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core in Rhino', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.component_body).toContain('verified original main');
    expect(reference.provenance.wasp_global_tolerance).toBe(0.002);
  });

  it.each(corpus.cases.filter((spec) => spec.id !== 'empty_mesh').map((spec) => [spec.id, spec]))(
    '%s: returns the GH free slots without changing state',
    (id, spec) => {
      const aggregation = meshScene(spec);
      const before = aggregation.aggregatedParts.map((part) => part.toData());
      expect(aggregation.checkBlockedConnections(aggregation.aggregatedParts[0])).toEqual(
        reference.cases[id].free
      );
      expect(aggregation.aggregatedParts.map((part) => part.toData())).toEqual(before);
      expect(reference.cases[id].query_unchanged).toBe(true);
    }
  );

  const roundtripCases = [
    'alone',
    'blocked0',
    'blocked02',
    'all_blocked',
    'blocked0_pose0',
    'blocked02_pose1',
  ];
  it.each(roundtripCases.flatMap((id) => [true, false].map((full) => [id, full])))(
    '%s: imported Full=%s data keeps masks, placed attributes and free slots',
    (id, full) => {
      const spec = caseSpec(id);
      const aggregation = meshScene(spec);
      // Light geometry recovery needs the unposed local shapes as bases.
      aggregation.parts = Object.fromEntries(
        aggregation.aggregatedParts.map((part) => [part.name, part.copy()])
      );
      aggregation.parts.A = smartBase();
      for (const [i, blocker] of spec.blockers.entries())
        aggregation.parts['obstacle' + i] = obstacle(blocker, i, i + 1);
      const free = reference.cases[id].free;
      const loaded = Aggregation.fromData(aggregation.toData(full));
      expect(loaded.checkBlockedConnections(loaded.aggregatedParts[0])).toEqual(free);
      expect(records(loaded.aggregatedParts[0])).toEqual(records(aggregation.aggregatedParts[0]));
      const again = Aggregation.fromData(loaded.toData(full));
      expect(records(again.aggregatedParts[0])).toEqual(records(aggregation.aggregatedParts[0]));
      expect(again.checkBlockedConnections(again.aggregatedParts[0])).toEqual(free);
    }
  );

  it('ignores active connections, colliders, mode and the occupancy graph', () => {
    const aggregation = meshScene(caseSpec('blocked0'));
    aggregation.mode = 1;
    aggregation.aggregatedParts[0].activeConnections = [];
    expect(aggregation.checkBlockedConnections(aggregation.aggregatedParts[0])).toEqual([1, 2]);
    const free = meshScene(corpus.cases[0]);
    free.aggregatedParts[0].activeConnections = [];
    expect(free.checkBlockedConnections(free.aggregatedParts[0])).toEqual([0, 1, 2]);
  });

  it('returns slot indices rather than noncontiguous Connection IDs', () => {
    const aggregation = meshScene(corpus.cases[0]);
    aggregation.aggregatedParts[0].connections.forEach((connection, i) => {
      connection.id = 99 + i;
    });
    expect(aggregation.checkBlockedConnections(aggregation.aggregatedParts[0])).toEqual([0, 1, 2]);
  });

  it('rejects an empty obstacle mesh instead of blocking like GH, unless no mesh is queried', () => {
    const aggregation = meshScene(caseSpec('empty_mesh'));
    const part = aggregation.aggregatedParts[0];
    expect(reference.cases.empty_mesh.free).toEqual([]);
    expect(() => aggregation.checkBlockedConnections(part)).toThrow(/empty mesh/);
    expect(aggregation.checkBlockedConnections(part, true)).toEqual([0, 1, 2]);
    expect(aggregation.checkBlockedConnections(part, false, new Graph())).toEqual([0, 1, 2]);
  });

  it('keeps double-precision points distinct at the strict tolerance boundary', () => {
    const aggregation = meshScene(caseSpec('blocked0'));
    const part = aggregation.aggregatedParts[0];
    part.connections[0].plane.origin.z = 0.002;
    expect(aggregation.checkBlockedConnections(part)).toEqual([0, 1, 2]);
    part.connections[0].plane.origin.z = 0.002 - 1e-10;
    expect(aggregation.checkBlockedConnections(part)).toEqual([1, 2]);
  });
});

describe('checkBlockedConnections mesh model coordinates', () => {
  it('rebuilds private caches after pose and marked buffer edits, keeping the source BVH and index', () => {
    const aggregation = meshScene(caseSpec('blocked0'));
    const part = aggregation.aggregatedParts[0];
    const mesh = aggregation.aggregatedParts[1].geo;
    const geometry = mesh.geometry;
    const sentinel = { caller: true };
    geometry.boundsTree = sentinel;
    const indices = Array.from(geometry.index.array);
    const positions = Array.from(geometry.attributes.position.array);
    expect(aggregation.checkBlockedConnections(part)).toEqual([1, 2]);
    mesh.position.x = 10;
    expect(aggregation.checkBlockedConnections(part)).toEqual([0, 1, 2]);
    mesh.position.x = 0;
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 4);
    position.needsUpdate = true;
    expect(aggregation.checkBlockedConnections(part)).toEqual([0, 2]);
    expect(geometry.boundsTree).toBe(sentinel);
    expect(Array.from(geometry.index.array)).toEqual(indices);
    expect(geometry.attributes.position.array[0]).toBe(positions[0] + 4);
  });

  it('ignores scene parents, visibility and draw ranges and accepts non-indexed meshes', () => {
    const aggregation = meshScene(caseSpec('blocked0'));
    const mesh = aggregation.aggregatedParts[1].geo;
    const group = new Group();
    group.position.set(100, 100, 100);
    group.add(mesh);
    group.updateMatrixWorld(true);
    mesh.visible = false;
    mesh.geometry = mesh.geometry.toNonIndexed();
    mesh.geometry.setDrawRange(0, 0);
    expect(aggregation.checkBlockedConnections(aggregation.aggregatedParts[0])).toEqual([1, 2]);
  });

  it('uses a manual matrix without changing mesh transforms or source buffers', () => {
    const aggregation = meshScene(caseSpec('blocked0'));
    const mesh = aggregation.aggregatedParts[1].geo;
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 0, 1, 0], 3)
    );
    mesh.geometry = geometry;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeTranslation(4, 0, 0);
    expect(aggregation.checkBlockedConnections(aggregation.aggregatedParts[0])).toEqual([0, 2]);
    expect(mesh.matrix.elements[12]).toBe(4);
    expect(mesh.geometry.attributes.position.getX(0)).toBe(-1);
  });
});

describe('checkBlockedConnections by connection origin', () => {
  it('returns every free slot when two walls share several contacts', () => {
    const a = wall(0, [0, 10, 20, 30, 40]);
    const b = wall(1);
    const aggregation = walls(a, b);
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([4]);
    expect(aggregation.checkBlockedConnections(b, true)).toEqual([]);
    // GH compares positions only: types, normals and Rules do not matter.
    expect(a.connections[0].type).not.toBe(b.connections[0].type);
    expect(a.connections[0].plane.zAxis.equals(b.connections[0].plane.zAxis)).toBe(true);
  });

  it('does not change active slots, connections, Rules, geometry or topology', () => {
    const a = wall(0);
    const b = wall(1, [10, 30], -1);
    const aggregation = walls(a, b);
    a.activeConnections = [0];
    b.activeConnections = [];
    aggregation.graph.addEdge(0, 1, 0, 0);
    const before = aggregation.toData();
    const slots = a.activeConnections;
    const connections = a.connections;
    const free = aggregation.checkBlockedConnections(a, true);
    expect(free).toEqual([0, 2]);
    free.push(99);
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([0, 2]);
    expect(aggregation.toData()).toEqual(before);
    expect(a.activeConnections).toBe(slots);
    expect(a.connections).toBe(connections);
  });

  it('skips equal-ID Parts and frees all slots of isolated Parts', () => {
    const a = wall(0);
    expect(walls(a, wall(0)).checkBlockedConnections(a, true)).toEqual([0, 1, 2, 3]);
    expect(walls(a).checkBlockedConnections(a, true)).toEqual([0, 1, 2, 3]);
    expect(walls(wall(1)).checkBlockedConnections(wall(2, []), true)).toEqual([]);
  });

  it('uses a strict model-unit distance with explicit and zero tolerances', () => {
    const a = wall(0, [0]);
    const b = wall(1, [0.002]);
    const aggregation = walls(a, b);
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([0]);
    expect(aggregation.checkBlockedConnections(a, true, null, 0.003)).toEqual([]);
    b.connections[0].plane.origin.y = 0.001;
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([]);
    b.connections[0].plane.origin.y = 0;
    expect(aggregation.checkBlockedConnections(a, true, null, 0)).toEqual([0]);
  });

  it('rejects invalid tolerances, graphs and flags', () => {
    const a = wall(0);
    const aggregation = walls(a);
    for (const tolerance of [-1, NaN, Infinity, '0.002'])
      expect(
        thrown(() => aggregation.checkBlockedConnections(a, true, null, tolerance))
      ).toMatchObject({ code: 'invalid_option', path: 'tolerance', message: /tolerance/ });
    expect(thrown(() => aggregation.checkBlockedConnections(a, true, {}))).toMatchObject({
      code: 'invalid_option',
      path: 'customGraph',
      message: /Graph/,
    });
    expect(thrown(() => aggregation.checkBlockedConnections(a, 'true'))).toMatchObject({
      code: 'invalid_option',
      path: 'connectionsOnly',
      message: /boolean/,
    });
  });

  it('handles repeated neighbours and coincident slots without duplicate-removal errors', () => {
    const a = wall(0, [0, 0, 10]);
    const aggregation = walls(a, wall(1, [0, 0]), wall(2, [0]), wall(3, [0]));
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([2]);
  });

  it('follows transformed connection frames without needing display meshes', () => {
    const a = wall(0);
    const b = wall(1).transform(new Matrix4().makeTranslation(100, 0, 0));
    const aggregation = walls(a, b);
    a.geo = null;
    b.geo = null;
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([0, 1, 2, 3]);
    aggregation.aggregatedParts[1] = wall(1).transform(new Matrix4().makeRotationX(Math.PI * 2));
    expect(aggregation.checkBlockedConnections(a, true)).toEqual([]);
  });
});

describe('checkBlockedConnections by custom graph', () => {
  it('closes outgoing slot indices, takes graph precedence and leaves absent nodes free', () => {
    const a = wall(0);
    const aggregation = walls(a, wall(1));
    const graph = new Graph();
    graph.addEdge(0, 1, 1, 2);
    graph.addEdge(0, 2, 3, 0);
    graph.addEdge(4, 0, 0, 2);
    expect(aggregation.checkBlockedConnections(a, false, graph)).toEqual([0, 2]);
    expect(aggregation.checkBlockedConnections(a, true, graph)).toEqual([0, 2]);
    expect(aggregation.checkBlockedConnections(wall(5), true, graph)).toEqual([0, 1, 2, 3]);
    expect(aggregation.checkBlockedConnections(a, true, new Graph())).toEqual([0, 1, 2, 3]);
  });

  it('closes a repeated outgoing slot once without changing the supplied graph', () => {
    const a = wall(0);
    const aggregation = walls(a);
    const graph = new Graph();
    graph.addEdge(0, 1, 2, 0);
    graph.addEdge(0, 2, 2, 0);
    const before = graph.toData();
    expect(aggregation.checkBlockedConnections(a, true, graph)).toEqual([0, 1, 3]);
    expect(graph.toData()).toEqual(before);
  });
});
