/** WaspJS tests — Runtime collision policy, next-ID access and working copies that share definitions. */
import { describe, expect, it } from 'vitest';
import { Aggregation, ModelError } from '../index.js';
import { thrown, translation } from './helpers/data.js';
import { boxAssembly, chain } from './helpers/aggregations.js';

// A chain of two A's and a detached A that occupies the next chain position.
function blocked() {
  const assembly = chain(boxAssembly(), 2);
  assembly.placeDetachedPart('A', translation(4, 0, 0));
  assembly.collisionCheck = true;
  return assembly;
}

describe('collision policy', () => {
  it("'off' skips collision checks without changing the stored coll_check flag", () => {
    const assembly = blocked();
    expect(assembly.placePartAtConnection(1, 1, 'A', 0).diagnostics[0].code).toBe('collision');
    const enforced = assembly.getValidPlacementsAtConnection('A', 1, 1);
    assembly.collisionPolicy = 'off';
    const unchecked = assembly.getValidPlacementsAtConnection('A', 1, 1);
    expect(unchecked.length).toBeGreaterThan(enforced.length);
    expect(assembly.placePartAtConnection(1, 1, 'A', 0).value).not.toBeNull();
    expect(assembly.toData().coll_check).toBe(true);
    expect(Aggregation.fromData(assembly.toData()).collisionPolicy).toBe('enforce');
  });

  it('rejects an unknown policy on assignment and keeps the current one', () => {
    const assembly = blocked();
    assembly.collisionPolicy = 'off';
    for (const policy of ['report', 'OFF', null, undefined, true])
      expect(thrown(() => (assembly.collisionPolicy = policy))).toMatchObject({
        name: 'ModelError',
        code: 'invalid_option',
        path: 'collisionPolicy',
      });
    expect(assembly.collisionPolicy).toBe('off');
    expect(assembly.placePartAtConnection(1, 1, 'A', 0).value).not.toBeNull();
  });

  it('keeps placement results identical with the bounds pre-check', () => {
    const assembly = blocked();
    const placements = assembly.getValidPlacementsForPart('A');
    assembly.collisionPolicy = 'off';
    const all = assembly.getValidPlacementsForPart('A');
    // Only placements whose collider overlaps a placed Part are removed.
    const kept = all.filter((option) => {
      assembly.collisionPolicy = 'enforce';
      return !assembly._checkCollision(option.transformedPart);
    });
    expect(placements.map((option) => [option.parentPartId, option.connectionId])).toEqual(
      kept.map((option) => [option.parentPartId, option.connectionId])
    );
  });
});

describe('next ID', () => {
  it('reads the next allocation and only moves forward', () => {
    const assembly = chain(boxAssembly(), 2);
    expect(assembly.nextId).toBe(2);
    assembly.nextId = 10;
    expect(assembly.placePartAtConnection(1, 1, 'A', 0).value.id).toBe(10);
    expect(assembly.nextId).toBe(11);
    for (const value of [5, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '12'])
      expect(() => (assembly.nextId = value)).toThrow(ModelError);
    expect(assembly.nextId).toBe(11);
  });

  it('lets a working copy share definitions and continue the ID sequence', () => {
    const source = chain(boxAssembly(), 3);
    const copy = new Aggregation(source.name, [], source.rules, source.randomSeed);
    copy.parts = source.parts;
    copy.collisionPolicy = 'off';
    copy.aggregatedParts = source.getParts().map((part) => {
      const owned = part.copy(true);
      owned.resetPart(copy.ruleIndex);
      owned.activeConnections = [...part.activeConnections];
      return owned;
    });
    copy.graph = Aggregation.fromData(source.toData()).graph;
    copy.nextId = source.nextId;
    const placed = copy.placePartAtConnection(2, 1, 'A', 0).value;
    expect(placed.id).toBe(3);
    expect(copy.ruleIndex).toBe(source.ruleIndex);
    expect(source.getParts()).toHaveLength(3);
  });
});
