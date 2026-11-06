/** Supported colliders/attributes/Fields and explicit external-target workflows. */
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Mesh, Vector3 } from 'three';
import {
  Aggregation,
  AdvancedPart,
  Attribute,
  SmartAttribute,
  Collider,
  Plane,
  Field,
  Rule,
  evaluateExternalTargets,
} from '../index.js';
import { definition, fixture, chain, translation, state, roundtrip } from './helpers/editing.js';
import fieldReference from './fixtures/gh-field-reference.json';

function advanced(name = 'A', length = 2, additional = true) {
  const part = definition(name, length);
  const extra = new Mesh(new BoxGeometry(0.25, 0.25, 0.25));
  extra.position.set(0, 3, 0);
  const result = new AdvancedPart(
    name,
    part.geo,
    part.connections,
    part.collider,
    part.attributes,
    additional ? new Collider([extra]) : null
  );
  result._extraData = { vendor: { keep: true } };
  return result;
}

describe('supported model state during staged edits', () => {
  it('moves, copies and replaces AdvancedParts without changing their existing transform signature', () => {
    const a = chain(fixture({ parts: [advanced('A'), advanced('B', 4)] }));
    expect(a.transformComponents([0, 1], translation(3)).value).not.toBeNull();
    const fragment = a.extractFragment([1, 2]).value;
    expect(a.insertFragment(fragment, translation(0, 20)).value).not.toBeNull();
    expect(a.replaceParts(new Map([[1, 'B']])).value).not.toBeNull();
    expect(a.getParts()[1]).toBeInstanceOf(AdvancedPart);
    expect(a.getParts()[1].additionalCollider.geometry[0].position.x).toBeCloseTo(6);
    expect(a.getParts()[1]._extraData).toEqual({ vendor: { keep: true } });
    roundtrip(a);
    const before = state(a);
    a.parts.C = definition('C');
    expect(a.replaceParts(new Map([[1, 'C']])).diagnostics[0].code).toBe('incompatible_part_class');
    delete a.parts.C;
    expect(state(a)).toEqual(before);
  });
  it('retains typed world geometry and remaps SmartAttribute connection references on replacement', () => {
    const a = chain(fixture());
    a.getParts()[1].attributes = [
      new Attribute('point', [{ type: 'Point', value: [2, 1, 0], valid: true }], true).toData(),
      new SmartAttribute(
        'smart',
        [{ type: 'String', value: 'keep', valid: true }],
        false,
        [a.parts.A.connections[0]],
        [1]
      ).toData(),
    ];
    const options = {
      connectionMappings: new Map([
        [
          1,
          new Map([
            [0, 1],
            [1, 0],
          ]),
        ],
      ]),
    };
    const preview = a.getReplacementPlan(new Map([[1, 'B']]), options).value;
    expect(preview).not.toBeNull();
    const oldPose = a.getParts()[1].transformation.clone();
    const plannedPose = preview.placements.find((p) => p.partId === 1).transform;
    const expectedPoint = new Vector3(2, 1, 0).applyMatrix4(
      plannedPose.clone().multiply(oldPose.invert())
    );
    expect(a.replaceParts(new Map([[1, 'B']]), options).value).not.toBeNull();
    const part = a.getParts()[1];
    expect(part.attributes[1].connections[0].id).toBe(1);
    expect(part.attributes[1].connections[0].part).toBe('B');
    expect(part.attributes[1].conn_mask).toEqual([1]);
    expect(part.attributes[0].values[0].value.every(Number.isFinite)).toBe(true);
    expect(
      new Vector3(...part.attributes[0].values[0].value).distanceTo(expectedPoint)
    ).toBeLessThan(1e-6);
    roundtrip(a);
  });
  it('invalidates scalar Field queues after topology edits and preserves them on failure', () => {
    const data = fieldReference.growth;
    const part = definition();
    const a = new Aggregation('field', [part], [new Rule('A', 1, 'A', 0)], 42, 0, null, [
      Field.fromData(globalThis.structuredClone(data.field)),
    ]);
    a.collisionCheck = false;
    a.placeFirstPart('A');
    a.placePartAtConnection(0, 1, 'A', 0);
    a._fieldQueueDirty = false;
    const before = state(a);
    expect(a.disconnectPart('missing').value).toBeNull();
    expect(state(a)).toEqual(before);
    expect(a.disconnectPart(1).value).not.toBeNull();
    expect(a._fieldQueueDirty).toBe(true);
    roundtrip(a);
  });
  it('rejects extra contact graph edges and malformed transforms instead of silently dropping state', () => {
    const a = chain(fixture());
    expect(a.transformComponents([0], {}).diagnostics[0].code).toBe('invalid_transform');
    a.graph.addEdge(2, 0, 1, 0);
    const before = state(a);
    expect(a.disconnectPart(1).diagnostics[0].code).toBe('unsupported_graph');
    expect(state(a)).toEqual(before);
  });
});

describe('read-only collider reports', () => {
  it('reports all primary collider meshes without changing enforcement or state', () => {
    const a = fixture();
    a.placeFirstPart('A');
    a.placeDetachedPart('A');
    const before = state(a);
    expect(a.getCollisionReport()).toEqual([
      { firstId: 0, secondId: 1, firstBlocked: true, secondBlocked: true },
    ]);
    expect(state(a)).toEqual(before);
    const p = a.getParts()[0],
      q = a.getParts()[1];
    p.collider.geometry[0].position.x = 10;
    expect(a.getCollisionReport()).toEqual([]);
    p.collider.geometry.push(q.collider.geometry[0].clone());
    expect(a.getCollisionReport()).toHaveLength(1);
  });
  it('retains directed multi-variant availability and never changes validConnections', () => {
    const a = fixture();
    a.placeFirstPart('A');
    a.placeDetachedPart('A');
    const part = a.getParts()[0],
      free = part.geo.clone();
    free.position.x = 10;
    part.collider = new Collider([part.geo, free], true, true, part.connections, [99]);
    const report = a.getCollisionReport()[0];
    expect(report.firstBlocked).toBe(false);
    expect(report.secondBlocked).toBe(true);
    expect(part.collider.validConnections).toEqual([99]);
  });
  it('checks mode-1 additional colliders even with primary enforcement disabled, without query mutation', () => {
    const a = new Aggregation('additional', [advanced(), advanced('B')], [], 42, 1);
    a.collisionCheck = false;
    a.placeDetachedPart('A');
    // Introduce an explicit imported-style state to query an intentional violation.
    const other = advanced('B').transform(translation(0, 3.2));
    other.id = 1;
    a.aggregatedParts.push(other);
    a.graph.addNode(1);
    const before = state(a);
    expect(a.getCollisionReport()[0].firstBlocked).toBe(true);
    expect(state(a)).toEqual(before);
    const rejected = a.transformComponents([0], translation(0, 0, 0));
    expect(rejected.diagnostics[0].code).toBe('collision');
    expect(state(a)).toEqual(before);
  });
});

describe('transient external targets', () => {
  function input() {
    return {
      part: definition(),
      units: 'mm',
      targets: [
        {
          owner: { namespace: 'context', id: 'machine' },
          connectionId: 0,
          type: 'socket',
          plane: new Plane(new Vector3(10, 0, 0), new Vector3(0, 1, 0), new Vector3(-1, 0, 0)),
        },
      ],
      compatibility: () => true,
    };
  }
  it('requires explicit compatibility and returns owned geometry without inventing a persistent joint', () => {
    const options = input(),
      before = options.part.toData();
    expect(evaluateExternalTargets({ ...options, compatibility: undefined }).value).toBeNull();
    expect(evaluateExternalTargets({ ...options, compatibility: () => false }).value).toEqual([]);
    const result = evaluateExternalTargets(options).value;
    expect(result).toHaveLength(2);
    expect(result[0].owner).toEqual({ namespace: 'context', id: 'machine' });
    expect(result[0].geometryChecked).toBe(true);
    expect(result[0].blocked).toBe(false);
    expect(result[0].transformedPart.parent).toBeNull();
    expect(options.part.toData()).toEqual(before);
    result[0].owner.id = 'changed';
    expect(options.targets[0].owner.id).toBe('machine');
    expect(
      evaluateExternalTargets({ ...options, compatibility: () => 'yes' }).diagnostics[0].code
    ).toBe('invalid_policy');
  });
  it('checks obstacles collectively with full collider variants and preserves caller data', () => {
    const options = input(),
      candidate = evaluateExternalTargets(options).value[0].transformedPart;
    const obstacle = definition('obstacle').transform(candidate.transformation);
    const before = obstacle.toData();
    const result = evaluateExternalTargets({
      ...options,
      obstacles: [{ owner: { namespace: 'fixed', id: 7 }, part: obstacle }],
    }).value;
    expect(result[0].blocked).toBe(true);
    expect(obstacle.toData()).toEqual(before);
  });
  it('validates target frames and preserves unexpected policy errors', () => {
    const options = input();
    expect(
      evaluateExternalTargets({ ...options, targets: [options.targets[0], options.targets[0]] })
        .value
    ).toBeNull();
    options.targets[0].plane.xAxis.set(0, 0, 0);
    expect(evaluateExternalTargets(options).value).toBeNull();
    expect(() =>
      evaluateExternalTargets({
        ...input(),
        compatibility() {
          throw new Error('host');
        },
      })
    ).toThrow('host');
  });
});
