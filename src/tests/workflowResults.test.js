/** WaspJS — canonical workflow results, growth progress and visible programming failures. */
import { describe, expect, it, vi } from 'vitest';
import * as W from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';

const clone = (value) => globalThis.structuredClone(value);
function assembly() {
  return new W.Aggregation(
    'results',
    corpus.parts.map((p) => W.Part.fromData(clone(p))),
    corpus.rules.map(W.Rule.fromData),
    42
  );
}

describe('public workflow result policy', () => {
  it.each(['importAggregation', 'generateRules'])(
    '%s reports expected input failure as null plus diagnostics',
    (name) => {
      const operation = Object.fromEntries(Object.entries(W))[name];
      const result = operation();
      expect(result.value).toBeNull();
      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            severity: 'error',
            code: expect.any(String),
            path: expect.any(String),
            message: expect.any(String),
          }),
        ])
      );
    }
  );

  it('returns registered Parts and actual removed Parts without success/part/error aliases', () => {
    const a = assembly();
    const seeded = a.placeFirstPart('A');
    expect(Object.keys(seeded).sort()).toEqual(['diagnostics', 'value']);
    expect(W).not.toHaveProperty('PlaneToPlane');
    expect(a).not.toHaveProperty('aggregate_rnd');
    expect(a).not.toHaveProperty('aggregated_parts');
    expect(seeded.value).toBe(a.getParts()[0]);
    expect(seeded.diagnostics).toEqual([]);
    const second = a.placePartAtConnection(0, 0, 'B', 1);
    expect(second.value).toBe(a.getParts()[1]);
    const before = clone(a.toData());
    expect(a.placePartAtConnection(0, 0, 'B', 1)).toMatchObject({
      value: null,
      diagnostics: [{ severity: 'error', code: 'inactive_connection' }],
    });
    expect(a.toData()).toEqual(before);
    expect(a.removePartFromAggregation(999)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unknown_part' }],
    });
    const removed = a.removePartFromAggregation(0);
    expect(removed.value).toEqual([seeded.value, second.value]);
    expect(a.getParts()).toEqual([]);
  });

  it('reports completed/partial random progress and a machine-readable stop reason', () => {
    const a = assembly();
    a.placeFirstPart('C'); // No outgoing rule: a supported, deterministic dead end.
    const before = clone(a.toData());
    expect(a.aggregateRandom(2)).toMatchObject({
      value: { requested: 2, added: 0, completed: false, reason: 'no_valid_placement' },
      diagnostics: [{ severity: 'warning', code: 'no_valid_placement' }],
    });
    expect(a.toData()).toEqual(before);
    expect(a.aggregateRandom(0)).toEqual({
      value: { requested: 0, added: 0, completed: true, reason: null },
      diagnostics: [],
    });
    expect(a.aggregateRandom(Infinity)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'invalid_count' }],
    });
  });

  it('returns target-adjustment progress and invokes the viewer after each successful model edit', () => {
    const a = assembly();
    a.placeFirstPart('A');
    const view = {
      addEntity: vi.fn(),
      removeEntity: vi.fn((part) => expect(a.getParts()).not.toContain(part)),
    };
    const result = a.modifyParts(0, view);
    expect(result).not.toBeInstanceOf(Promise);
    expect(result.value).toMatchObject({
      target: 0,
      count: 0,
      completed: true,
      reason: null,
      added: [],
    });
    expect(result.value.removed).toHaveLength(1);
    expect(view.removeEntity).toHaveBeenCalledTimes(1);
    expect(a.modifyParts(-1, view)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'invalid_count' }],
    });
  });

  it('propagates unexpected implementation errors instead of diagnosing user input', () => {
    const a = assembly();
    const bug = Object.assign(new Error('unexpected implementation failure'), { code: 'HOST_BUG' });
    vi.spyOn(a.parts.A, 'copy').mockImplementation(() => {
      throw bug;
    });
    expect(() => a.placeFirstPart('A')).toThrow(bug);
    const reader = vi.spyOn(W.Aggregation, 'fromData').mockImplementation(() => {
      throw bug;
    });
    try {
      expect(() => W.importAggregation({ format: 'core', data: assembly().toData() })).toThrow(bug);
    } finally {
      reader.mockRestore();
    }
    const host = assembly();
    host.placeFirstPart('A');
    expect(() =>
      host.modifyParts(0, {
        removeEntity() {
          throw bug;
        },
      })
    ).toThrow(bug);
  });

  it('keeps technical constructors/decoders and pure getters direct', () => {
    const a = assembly();
    expect(a.getParts()).toBe(a.aggregatedParts);
    expect(W.Aggregation.fromData(a.toData())).toBeInstanceOf(W.Aggregation);
    expect(() => W.Aggregation.fromData({ aggregation_name: 'compact', parts: {} })).toThrow(
      /Compact/
    );
    expect(a.graph.countEdges()).toBe(0);
  });

  it('diagnoses malformed serialized transforms without treating them as code defects', () => {
    const a = assembly();
    a.placeFirstPart('A');
    const full = a.toData();
    full.aggregated_parts[0].transform.M00 = 'invalid';
    expect(W.importAggregation({ format: 'core', data: full })).toMatchObject({
      value: null,
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'invalid_transform' })]),
    });
  });

  it.each([null, [], 1, 'invalid', undefined])(
    'checks serialized Plane record shape in workflow validation: %s',
    (frame) => {
      const a = assembly();
      const connectionData = a.toData();
      if (frame === undefined) delete connectionData.parts[0].connections[0].plane;
      else connectionData.parts[0].connections[0].plane = frame;
      const before = clone(connectionData);
      expect(W.importAggregation({ format: 'core', data: connectionData })).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'invalid_plane' })]),
      });
      expect(connectionData).toEqual(before);
    }
  );
});
