/** WaspJS — canonical workflow results, growth progress and visible programming failures. */
import { describe, expect, it, vi } from 'vitest';
import * as W from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';
import fieldReference from './fixtures/gh-field-reference.json';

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
  it.each([
    'createPart',
    'createConnectionsFromPlanes',
    'createCollider',
    'createRule',
    'parseRule',
    'createAttribute',
    'createSmartAttribute',
    'createAdvancedPart',
    'getAttributeValuesByName',
    'filterPartsByName',
    'createFieldGrid',
    'createField',
    'orientField',
    'preflightDataset',
    'importAggregation',
    'generateRules',
    'createPartCatalog',
    'getValidSmartAttributes',
    'loadAggregation',
  ])('%s reports expected input failure as null plus diagnostics', (name) => {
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
  });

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
    a.mode = 3;
    expect(a.aggregateRandom(1)).toMatchObject({
      value: null,
      diagnostics: [{ severity: 'error', code: 'unsupported_mode' }],
    });
  });

  it('reports partial Field progress without losing the successfully registered prefix', () => {
    const a = new W.Aggregation(
      'field',
      [W.Part.fromData(clone(fieldReference.growth.base))],
      fieldReference.growth.rules.map(W.Rule.fromData),
      42,
      0,
      null,
      [W.Field.fromData(clone(fieldReference.growth.field))]
    );
    const result = a.aggregateField(20);
    expect(result.value).toMatchObject({
      requested: 20,
      added: 6,
      completed: false,
      reason: 'no_valid_placement',
    });
    expect(a.getParts()).toHaveLength(6);
    expect(W.Aggregation.fromData(a.toData(false)).getParts()).toHaveLength(6);
    expect(assembly().aggregateField(1)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'missing_field' }],
    });
    const bug = Object.assign(new Error('host transform failed'), { code: 'HOST_BUG' });
    vi.spyOn(a.parts[fieldReference.growth.base.name], 'transform').mockImplementation(() => {
      throw bug;
    });
    a.removePartFromAggregation(a.getParts()[0].id);
    expect(() => a.aggregateField(1)).toThrow(bug);
  });

  it('returns target-adjustment progress and invokes the viewer after each successful model edit', async () => {
    const a = assembly();
    a.placeFirstPart('A');
    const view = {
      addEntity: vi.fn(),
      removeEntity: vi.fn((part) => expect(a.getParts()).not.toContain(part)),
    };
    const result = await a.modifyParts(0, view);
    expect(result.value).toMatchObject({
      target: 0,
      count: 0,
      completed: true,
      reason: null,
      added: [],
    });
    expect(result.value.removed).toHaveLength(1);
    expect(view.removeEntity).toHaveBeenCalledTimes(1);
    expect(await a.modifyParts(-1, view)).toMatchObject({
      value: null,
      diagnostics: [{ code: 'invalid_count' }],
    });
  });

  it('counts a registered Field seed when a later queue guard stops the batch', () => {
    const field = W.Field.fromData(clone(fieldReference.growth.field));
    const second = field.copy();
    second.name = 'other';
    const a = new W.Aggregation(
      'guarded',
      corpus.parts.map((part) => W.Part.fromData(clone(part))),
      corpus.rules.map(W.Rule.fromData),
      42,
      0,
      null,
      [field, second]
    );
    // A direct live edit bypasses construction checks; the queue retains its model guard.
    a.parts.B.field = 'missing';
    a.randomFn = () => 0;
    expect(a.aggregateField(2)).toMatchObject({
      value: { requested: 2, added: 1, completed: false, reason: 'invalid_model' },
      diagnostics: [{ severity: 'warning', code: 'invalid_model' }],
    });
    expect(a.getParts().map((part) => part.name)).toEqual(['A']);
    expect(a.graph.getNodes()).toEqual([0]);
    expect(a._fieldQueueDirty).toBe(true);
    a.removePartFromAggregation(0);
    expect(a.aggregateField(1)).toMatchObject({
      value: { requested: 1, added: 1, completed: true, reason: null },
      diagnostics: [{ severity: 'warning', code: 'invalid_model' }],
    });
  });

  it('propagates unexpected implementation errors instead of diagnosing user input', async () => {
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
    const part = assembly().getBaseParts()[0];
    vi.spyOn(part.geo, 'clone').mockImplementation(() => {
      throw bug;
    });
    expect(() =>
      W.createPart({
        name: 'Bug',
        geometry: part.geo,
        collider: part.collider,
        connections: part.connections,
      })
    ).toThrow(bug);
    const host = assembly();
    host.placeFirstPart('A');
    await expect(
      host.modifyParts(0, {
        removeEntity() {
          throw bug;
        },
      })
    ).rejects.toThrow(bug);
  });

  it('keeps technical constructors/decoders and pure getters direct', () => {
    const a = assembly();
    expect(a.getParts()).toBe(a.aggregatedParts);
    expect(W.Aggregation.fromData(a.toData())).toBeInstanceOf(W.Aggregation);
    expect(() => W.Aggregation.fromData({ mode: 3 })).toThrow(/modes/);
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
    for (const transform of [undefined, null, 1, 'invalid']) {
      const compact = a.toFileData();
      if (transform === undefined) delete compact.parts[0].transform;
      else compact.parts[0].transform = transform;
      expect(W.loadAggregation(compact, a.getBaseParts(), a.rules)).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_transform' }),
        ]),
      });
    }
  });

  it('diagnoses malformed serialized Field points at the checked boundary', () => {
    const data = assembly().toData();
    const field = clone(fieldReference.growth.field);
    field.pts = ['invalid'];
    data.field = [field];
    expect(W.importAggregation({ format: 'core', data })).toMatchObject({
      value: null,
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'invalid_grid' })]),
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

      const fieldData = a.toData();
      const field = clone(fieldReference.growth.field);
      if (frame === undefined) delete field.plane;
      else field.plane = frame;
      fieldData.field = [field];
      expect(W.importAggregation({ format: 'core', data: fieldData })).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_grid', path: 'data.field[0].plane' }),
        ]),
      });

      const value = { type: 'Plane', valid: true };
      if (frame !== undefined) value.value = frame;
      expect(
        W.createAttribute({ name: 'frame', values: [value], transformable: true })
      ).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'invalid_plane' })]),
      });
      const base = a.getBaseParts()[0];
      expect(
        W.createPart({
          name: base.name,
          geometry: base.geo,
          collider: base.collider,
          connections: base.connections,
          attributes: [
            { class_type: 'Attribute', name: 'frame', values: [value], transformable: true },
          ],
        })
      ).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_attribute' }),
        ]),
      });
      const connection = { id: 0, part: base.name, type: '' };
      if (frame !== undefined) connection.plane = frame;
      expect(
        W.createPart({
          name: base.name,
          geometry: base.geo,
          collider: base.collider,
          connections: base.connections,
          attributes: [
            {
              class_type: 'SmartAttribute',
              name: 'frame',
              values: ['static'],
              transformable: false,
              connections: [connection],
              conn_mask: [0],
            },
          ],
        })
      ).toMatchObject({
        value: null,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_attribute' }),
        ]),
      });
    }
  );
});
