/** WaspJS tests — Connection contact query: coinciding, opposing, unjoined frames through a spatial hash. */
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { ModelError } from '../index.js';
import { thrown, translation } from './helpers/data.js';
import { boxAssembly, chain } from './helpers/aggregations.js';

// A chain A0–A1 along X (connection 1 at +X, 0 at −X) plus a detached A whose
// connection 0 meets the open connection 1 of A1 at x = 3.
function scene(pose = translation(4, 0, 0)) {
  const assembly = chain(boxAssembly(), 2);
  assembly.placeDetachedPart('A', pose);
  return assembly;
}
const contact = (firstId, firstConnectionId, secondId, secondConnectionId) => ({
  firstId,
  firstConnectionId,
  secondId,
  secondConnectionId,
});
// Rotation about Z around the shared point x = 3, applied after the detached pose.
const tilted = (angle) =>
  translation(3, 0, 0)
    .multiply(new Matrix4().makeRotationZ(angle))
    .multiply(translation(-3, 0, 0))
    .multiply(translation(4, 0, 0));

describe('connection contacts', () => {
  it('reports unjoined coinciding frames once and leaves joints out', () => {
    const assembly = scene();
    expect(assembly.getConnectionContacts()).toEqual([contact(1, 1, 2, 0)]);
    // The A0–A1 joint coincides too, but it is a parent joint.
    expect(assembly.getParts()[1].parent).toBe(0);
  });

  it('matches one Part, including an unplaced candidate, against the placed Parts', () => {
    const assembly = scene();
    expect(assembly.getConnectionContacts({ part: assembly.getParts()[2] })).toEqual([
      contact(2, 0, 1, 1),
    ]);
    const candidate = assembly.parts.A.transform(translation(6, 0, 0));
    expect(assembly.getConnectionContacts({ part: candidate })).toEqual([contact(null, 0, 2, 1)]);
  });

  it('uses a strict origin tolerance and opposing normals within the angle tolerance', () => {
    expect(scene(translation(4.001, 0, 0)).getConnectionContacts()).toHaveLength(1);
    expect(scene(translation(4.003, 0, 0)).getConnectionContacts()).toEqual([]);
    expect(scene(translation(4.003, 0, 0)).getConnectionContacts({ tolerance: 0.01 })).toHaveLength(
      1
    );
    expect(scene().getConnectionContacts({ tolerance: 0 })).toEqual([]);
    const assembly = scene(tilted(1e-3));
    expect(assembly.getConnectionContacts()).toEqual([]);
    expect(assembly.getConnectionContacts({ angleTolerance: 1e-2 })).toHaveLength(1);
    // Perpendicular frames at one origin are not contacts.
    expect(scene(tilted(Math.PI / 2)).getConnectionContacts({ angleTolerance: 1 })).toEqual([]);
  });

  it('optionally keeps only pairs that a rule permits in either direction', () => {
    const assembly = scene();
    expect(assembly.getConnectionContacts({ checkRules: true })).toHaveLength(1);
    assembly.rules = assembly.rules.filter(
      (rule) => !(rule.partA === 'A' && rule.partB === 'A' && rule.connectionB === 0)
    );
    // Only A:0 → A:1 is left, the reverse direction of the contact.
    expect(assembly.getConnectionContacts({ checkRules: true })).toHaveLength(1);
    assembly.rules = [];
    expect(assembly.getConnectionContacts({ checkRules: true })).toEqual([]);
    expect(assembly.getConnectionContacts()).toHaveLength(1);
  });

  it('excludes extra graph edges and matches a brute-force search', () => {
    const assembly = boxAssembly();
    for (let index = 0; index < 60; index++) {
      const x = (index % 10) * 2 + (index % 3) * 0.0005;
      const y = Math.floor(index / 10) * 1.5;
      assembly.placeDetachedPart('A', translation(x, y, 0));
    }
    const parts = assembly.getParts();
    const expected = [];
    for (const [i, first] of parts.entries())
      for (const second of parts.slice(i + 1))
        first.connections.forEach((a, ai) =>
          second.connections.forEach((b, bi) => {
            if (a.plane.origin.distanceTo(b.plane.origin) < 0.002)
              expected.push(contact(first.id, ai, second.id, bi));
          })
        );
    expect(expected.length).toBeGreaterThan(20);
    expect(assembly.getConnectionContacts()).toEqual(expected);
    const [{ firstId, firstConnectionId, secondId, secondConnectionId }] = expected;
    assembly.graph.addEdge(firstId, secondId, firstConnectionId, secondConnectionId);
    expect(assembly.getConnectionContacts()).toEqual(expected.slice(1));
  });

  it('rejects invalid options and nonfinite origins', () => {
    const assembly = scene();
    for (const options of [{ tolerance: -1 }, { angleTolerance: NaN }, { checkRules: 1 }])
      expect(() => assembly.getConnectionContacts(options)).toThrow(ModelError);
    for (const options of [null, 'part', [], 0.01])
      expect(thrown(() => assembly.getConnectionContacts(options))).toMatchObject({
        code: 'invalid_option',
      });
    expect(thrown(() => assembly.getConnectionContacts({ tolerence: 0.01 }))).toMatchObject({
      code: 'invalid_option',
      path: 'tolerence',
    });
    assembly.getParts()[0].connections[0].plane.origin.x = Infinity;
    expect(() => assembly.getConnectionContacts()).toThrow(/origin/);
  });
});
