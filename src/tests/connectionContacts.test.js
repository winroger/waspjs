/** WaspJS — GH-source-derived connection-only/custom-graph queries; no native Rhino execution. */
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Mesh, Vector3, Matrix4 } from 'three';
import { Aggregation, Collider, Connection, Graph, Part, Plane } from '../index.js';

function wall(id, offsets = [0, 10, 20, 30], normal = 1) {
  return new Part(
    `wall-${id}`,
    new Mesh(new BoxGeometry(1, 1, 1)),
    offsets.map(
      (y, index) =>
        new Connection(
          new Plane(new Vector3(0, y, 0), new Vector3(0, 1, 0), new Vector3(normal, 0, 0)),
          `slot-${id}-${index}`,
          `wall-${id}`,
          index
        )
    ),
    new Collider([]),
    [],
    100,
    id
  );
}
function scene(...parts) {
  const assembly = new Aggregation('contacts', [], [], 1);
  assembly.aggregatedParts = parts;
  return assembly;
}

describe('GH connection-origin occupancy query', () => {
  it('returns every free index when the same two walls share several secondary contacts', () => {
    const a = wall(0, [0, 10, 20, 30, 40]),
      b = wall(1);
    const assembly = scene(a, b);
    expect(assembly.checkBlockedConnections(a, true)).toEqual([4]);
    expect(assembly.checkBlockedConnections(b, true)).toEqual([]);
    // Position-only GH semantics do not require matching types, opposing normals or rules.
    expect(a.connections[0].type).not.toBe(b.connections[0].type);
    expect(a.connections[0].plane.zAxis.equals(b.connections[0].plane.zAxis)).toBe(true);
  });
  it('does not change active slots, connection/rule state, geometry or topology', () => {
    const a = wall(0),
      b = wall(1, [10, 30], -1),
      assembly = scene(a, b);
    a.activeConnections = [0];
    b.activeConnections = [];
    assembly.graph.addEdge(0, 1, 0, 0);
    const before = assembly.toData(),
      slots = a.activeConnections,
      connections = a.connections;
    const free = assembly.checkBlockedConnections(a, true);
    expect(free).toEqual([0, 2]);
    free.push(99);
    expect(assembly.checkBlockedConnections(a, true)).toEqual([0, 2]);
    expect(assembly.toData()).toEqual(before);
    expect(a.activeConnections).toBe(slots);
    expect(a.connections).toBe(connections);
  });
  it('skips equal-ID Parts and returns all slots for isolated Parts or Parts without connections', () => {
    const a = wall(0),
      assembly = scene(a, wall(0));
    expect(assembly.checkBlockedConnections(a, true)).toEqual([0, 1, 2, 3]);
    expect(scene(a).checkBlockedConnections(a, true)).toEqual([0, 1, 2, 3]);
    expect(scene(wall(1)).checkBlockedConnections(wall(2, []), true)).toEqual([]);
  });
  it('uses strict model-unit distance, including zero and explicit tolerances', () => {
    const a = wall(0, [0]),
      b = wall(1, [0.002]),
      assembly = scene(a, b);
    expect(assembly.checkBlockedConnections(a, true)).toEqual([0]);
    expect(assembly.checkBlockedConnections(a, true, null, 0.003)).toEqual([]);
    b.connections[0].plane.origin.y = 0.001;
    expect(assembly.checkBlockedConnections(a, true)).toEqual([]);
    b.connections[0].plane.origin.y = 0;
    expect(assembly.checkBlockedConnections(a, true, null, 0)).toEqual([0]);
    for (const tolerance of [-1, NaN, Infinity, '0.002'])
      expect(() => assembly.checkBlockedConnections(a, true, null, tolerance)).toThrow(/tolerance/);
  });
  it('handles repeated neighbours and coincident rotations without duplicate-removal errors', () => {
    const a = wall(0, [0, 0, 10]),
      assembly = scene(a, wall(1, [0, 0]), wall(2, [0]), wall(3, [0]));
    expect(assembly.checkBlockedConnections(a, true)).toEqual([2]);
  });
  it('follows transformed model frames, with no dependency on display meshes or bounds', () => {
    const a = wall(0),
      b = wall(1).transform(new Matrix4().makeTranslation(100, 0, 0)),
      assembly = scene(a, b);
    a.geo = null;
    b.geo = null;
    expect(assembly.checkBlockedConnections(a, true)).toEqual([0, 1, 2, 3]);
    assembly.aggregatedParts[1] = wall(1).transform(new Matrix4().makeRotationX(Math.PI * 2));
    expect(assembly.checkBlockedConnections(a, true)).toEqual([]);
  });
});

describe('GH custom-graph occupancy query', () => {
  it('uses outgoing indices with graph precedence and leaves absent nodes free', () => {
    const a = wall(0),
      assembly = scene(a, wall(1)),
      graph = new Graph();
    graph.addEdge(0, 1, 1, 2);
    graph.addEdge(0, 2, 3, 0);
    graph.addEdge(4, 0, 0, 2);
    expect(assembly.checkBlockedConnections(a, false, graph)).toEqual([0, 2]);
    expect(assembly.checkBlockedConnections(a, true, graph)).toEqual([0, 2]);
    expect(assembly.checkBlockedConnections(wall(5), true, graph)).toEqual([0, 1, 2, 3]);
    expect(assembly.checkBlockedConnections(a, true, new Graph())).toEqual([0, 1, 2, 3]);
  });
  it('closes repeated outgoing slots once without changing the supplied graph', () => {
    const a = wall(0),
      assembly = scene(a),
      graph = new Graph();
    graph.addEdge(0, 1, 2, 0);
    graph.addEdge(0, 2, 2, 0);
    const before = graph.toData();
    expect(assembly.checkBlockedConnections(a, true, graph)).toEqual([0, 1, 3]);
    expect(graph.toData()).toEqual(before);
    expect(() => assembly.checkBlockedConnections(a, true, {})).toThrow(/Graph/);
    expect(() => assembly.checkBlockedConnections(a, 'true')).toThrow(/boolean/);
  });
});
