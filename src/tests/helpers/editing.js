/** Synthetic public assembly fixtures; no manufacturer data. */
import { BoxGeometry, Mesh, Matrix4, Vector3 } from 'three';
import { expect } from 'vitest';
import { Aggregation, Part, Plane, Connection, Collider, Rule, PartCatalog } from '../../index.js';

export const translation = (x = 0, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);
export function definition(name = 'A', length = 2, variants = false) {
  const mesh = new Mesh(new BoxGeometry(0.5, 0.5, 0.5));
  const connections = [-1, 1].flatMap((side) =>
    (variants ? [0, Math.PI / 2] : [0]).map((angle) => {
      const tangent = new Vector3(0, Math.cos(angle), Math.sin(angle));
      return new Connection(
        new Plane(new Vector3((side * length) / 2, 0, 0), tangent, new Vector3(side, 0, 0)),
        'socket',
        name,
        0
      );
    })
  );
  return new Part(name, mesh, connections, new Collider([mesh.clone()]), [
    { note: { value: 'owned' } },
  ]);
}
export function fixture({ stock = null, parts = [definition('A'), definition('B', 4)] } = {}) {
  const rules = [];
  for (const a of parts)
    for (const b of parts)
      for (const ca of a.connections)
        for (const cb of b.connections) rules.push(new Rule(a.name, ca.id, b.name, cb.id));
  const assembly = new Aggregation(
    'edit',
    parts,
    rules,
    42,
    0,
    stock === null
      ? null
      : new PartCatalog(
          parts.map((p) => p.name),
          stock
        )
  );
  assembly.collisionCheck = false;
  return assembly;
}
export function chain(assembly, count = 3) {
  let part = assembly.placeFirstPart('A').value;
  for (let i = 1; i < count; i++) part = assembly.placePartAtConnection(part.id, 1, 'A', 0).value;
  return assembly;
}
export function state(a) {
  return {
    data: globalThis.structuredClone(a.toData()),
    next: a._nextId,
    removed: [...a.removedParts],
    queue: [...a.aggregationQueue],
    dirty: a._fieldQueueDirty,
  };
}
export function roundtrip(a) {
  for (const full of [true, false]) {
    const loaded = Aggregation.fromData(globalThis.structuredClone(a.toData(full)));
    expect(loaded.getParts().map((p) => [p.id, p.parent, p.children, p.activeConnections])).toEqual(
      a.getParts().map((p) => [p.id, p.parent, p.children, p.activeConnections])
    );
    expect(loaded.graph.toData()).toEqual(a.graph.toData());
    for (const [i, part] of a.getParts().entries())
      expect(
        loaded
          .getParts()
          [i].connections[0].plane.origin.distanceTo(part.connections[0].plane.origin)
      ).toBeLessThan(1e-5);
  }
}
