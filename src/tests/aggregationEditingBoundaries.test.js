/** WaspJS — JS-specific ID exhaustion and sequence-independent editing regressions. */
import { describe, expect, it, vi } from 'vitest';
import { Aggregation, Field, Part, PartCatalog, Rule, importAggregation } from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';
import fieldReference from './fixtures/gh-field-reference.json';

const clone = value => globalThis.structuredClone(value);
const maxId = Number.MAX_SAFE_INTEGER;
function assembly(inventory = false) {
    const parts = corpus.parts.map(raw => Part.fromData(clone(raw)));
    return new Aggregation('editing', parts, corpus.rules.map(Rule.fromData), 42, 0,
        inventory ? new PartCatalog(parts.map(p => p.name), parts.map(() => 5)) : null);
}
function fieldAssembly() {
    return new Aggregation('field-editing', [Part.fromData(clone(fieldReference.growth.base))],
        fieldReference.growth.rules.map(Rule.fromData), 42, 0, null,
        [Field.fromData(clone(fieldReference.growth.field))]);
}
function remap(aggregation, ids, full = true, sequence = ids) {
    const data = clone(aggregation.toData(full));
    const mapping = new Map(aggregation.getParts().map((part, i) => [part.id, ids[i]]));
    const map = id => id === null ? null : mapping.get(id);
    const records = Object.values(data.aggregated_parts).map(part => ({ ...part,
        id: map(part.id), parent: map(part.parent), children: part.children.map(map) }));
    data.aggregated_parts = Object.fromEntries(records.map(part => [part.id, part]));
    data.aggregated_parts_sequence = sequence;
    data.graph = {};
    const loaded = importAggregation({ format: 'core', data });
    expect(loaded.diagnostics).toEqual([]);
    expect(loaded.value).not.toBeNull();
    return loaded.value;
}
function state(aggregation) {
    return { data: clone(aggregation.toData()), nextId: aggregation._nextId,
        removed: [...aggregation.removed_parts], queue: [...aggregation.aggregation_queue],
        scores: [...aggregation.queue_values], count: aggregation.queue_count,
        dirty: aggregation._fieldQueueDirty, revisions: [...aggregation._fieldRevisions] };
}
function roundtrip(aggregation) {
    const ids = aggregation.getParts().map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const full of [true, false]) {
        const data = aggregation.toData(full);
        expect(Object.keys(data.aggregated_parts)).toHaveLength(ids.length);
        const loaded = importAggregation({ format: 'core', data });
        expect(loaded.diagnostics).toEqual([]);
        expect(loaded.value.getParts().map(p => p.id)).toEqual(ids);
    }
}
function viewerFor(aggregation) {
    const visible = new Set(aggregation.getParts().map(p => p.id));
    return { visible, addEntity: vi.fn(part => visible.add(part.id)),
        removeEntity: vi.fn(part => visible.delete(part.id)) };
}

describe('safe numeric Part ID allocation', () => {
    it.each([[maxId, true], [maxId, false], [maxId - 1, true], [maxId - 1, false]])(
        'keeps imported ID %s safe through Full=%s continuation and export', (id, full) => {
            const source = assembly(true);
            source.placeFirstPart('A');
            const a = remap(source, [id], full);
            let parentId = id;
            if (id < maxId) {
                const placed = a.placePartAtConnection(id, 0, 'B', 1);
                expect(placed.success).toBe(true);
                expect(placed.part.id).toBe(maxId);
                expect(a.catalog.dict.B).toBe(4);
                parentId = placed.part.id;
            }
            const before = state(a);
            for (let repeat = 0; repeat < 2; repeat++) {
                expect(a.placePartAtConnection(parentId, 0, 'B', 1)).toEqual({
                    success: false, error: 'Part ID range exhausted' });
                expect(state(a)).toEqual(before);
            }
            roundtrip(a);
        });

    it.each(['placeFirstPart', 'addFirstPartToAggregation', 'addPartToAggregation'])(
        '%s uses the last safe seed ID once, including after removal', method => {
            const source = assembly(true);
            source.placeFirstPart('A');
            const a = remap(source, [maxId - 1]);
            a.removePartFromAggregation(maxId - 1);
            const seeded = a[method]('A');
            expect(method === 'placeFirstPart' ? seeded.success : seeded).toBe(true);
            expect(a.getParts().map(p => p.id)).toEqual([maxId]);
            roundtrip(a);
            a.removePartFromAggregation(maxId);
            const draw = vi.spyOn(a, 'randomFn');
            const before = state(a);
            const stopped = a[method]('A');
            expect(stopped).toEqual(method === 'placeFirstPart'
                ? { success: false, error: 'Part ID range exhausted' } : false);
            expect(draw).not.toHaveBeenCalled();
            expect(state(a)).toEqual(before);
        });

    it('stops random attachment and batch growth before drawing or changing stock/slots', () => {
        const source = assembly(true);
        source.placeFirstPart('A');
        const a = remap(source, [maxId]);
        const draw = vi.spyOn(a, 'randomFn');
        const before = state(a);
        expect(a.addPartToAggregation()).toBe(false);
        expect(a.aggregate_rnd(2)).toBe('Could not place 2 parts');
        expect(draw).not.toHaveBeenCalled();
        expect(state(a)).toEqual(before);
        a.removePartFromAggregation(maxId);
        const empty = state(a);
        expect(a.aggregate_rnd(1)).toBe('Could not place 1 parts');
        expect(state(a)).toEqual(empty);
    });

    it('keeps completed random batch progress when the next ID is exhausted', () => {
        const source = assembly();
        source.placeFirstPart('A');
        const a = remap(source, [maxId - 1]);
        a.coll_check = false;
        expect(a.aggregate_rnd(2)).toBe('Could not place 1 parts');
        expect(a.getParts().map(p => p.id)).toEqual([maxId - 1, maxId]);
        roundtrip(a);
    });

    it('preserves Field queues when stopping after the last safe attachment', () => {
        const source = fieldAssembly();
        source.aggregate_field(1);
        const a = remap(source, [maxId - 1], false);
        expect(a.aggregate_field(2)).toBe('Could not place 1 parts');
        expect(a.getParts().map(p => p.id)).toEqual([maxId - 1, maxId]);
        roundtrip(a);
        expect(a.queue_count).toBeGreaterThan(0);
        const before = state(a);
        expect(a.aggregate_field(1)).toBe('Could not place 1 parts');
        expect(state(a)).toEqual(before);
        // Even a dirty queue must remain untouched when no ID can be allocated.
        a.setActivePartTypes(['Block']);
        const dirty = state(a);
        expect(a.aggregate_field(1)).toBe('Could not place 1 parts');
        expect(state(a)).toEqual(dirty);
    });

    it('uses the last safe Field seed once without reusing it after removal', () => {
        const source = fieldAssembly();
        source.aggregate_field(1);
        const a = remap(source, [maxId - 1]);
        a.removePartFromAggregation(maxId - 1);
        expect(a.aggregate_field(1)).toBe(true);
        expect(a.getParts().map(p => p.id)).toEqual([maxId]);
        a.removePartFromAggregation(maxId);
        const draw = vi.spyOn(a, 'randomFn');
        const before = state(a);
        expect(a.aggregate_field(1)).toBe('Could not place 1 parts');
        expect(draw).not.toHaveBeenCalled();
        expect(state(a)).toEqual(before);
    });
});

describe('sequence-independent viewer-coordinated shrinking', () => {
    it.each([[true, 0], [false, 0], [true, 1], [false, 1]])(
        'shrinks a child-before-parent Full=%s import to %s', async (full, target) => {
            const source = assembly(true);
            source.placeFirstPart('A');
            source.placePartAtConnection(0, 0, 'B', 1);
            const a = remap(source, [0, 1], full, [1, 0]);
            const live = a.getParts(), viewer = viewerFor(a);
            await expect(a.modifyParts(target, viewer)).resolves.toBeUndefined();
            expect(a.getParts()).toBe(live);
            expect(a.getParts().map(p => p.id)).toEqual(target ? [0] : []);
            expect([...viewer.visible]).toEqual(target ? [0] : []);
            expect(viewer.removeEntity.mock.calls.map(([p]) => p.id)).toEqual(target ? [1] : [1, 0]);
            expect(a.catalog.dict.B).toBe(5);
            expect(a.catalog.dict.A).toBe(target ? 4 : 5);
            if (target) expect(a.getParts()[0].active_connections).toContain(0);
            roundtrip(a);
        });

    it('removes the last leaf by parent links in a reordered, mixed-ID branching import', async () => {
        const source = assembly(true);
        source.placeFirstPart('A');
        source.placePartAtConnection(0, 0, 'B', 1);
        source.placePartAtConnection(0, 1, 'B', 0);
        source.placePartAtConnection(1, 0, 'B', 1);
        expect(source.getParts()).toHaveLength(4);
        const a = remap(source, ['root', 70, 'side', 100], false, [100, 'side', 70, 'root']);
        const viewer = viewerFor(a);
        await a.modifyParts(2, viewer);
        expect(a.getParts().map(p => p.id)).toEqual([70, 'root']);
        expect([...viewer.visible].sort()).toEqual([70, 'root'].sort());
        expect(viewer.removeEntity.mock.calls.map(([p]) => p.id)).toEqual(['side', 100]);
        expect(a.getParts().find(p => p.id === 'root').active_connections).toContain(1);
        expect(a.getParts().find(p => p.id === 70).active_connections).toContain(0);
        expect(a.catalog.dict).toMatchObject({ A: 4, B: 4 });
        roundtrip(a);
    });

    it('does not remove a viewer entity before a refund failure rejects the model edit', async () => {
        const source = assembly(true);
        source.placeFirstPart('A');
        const a = remap(source, [0]);
        a.catalog = new PartCatalog(['A'], [maxId]);
        const viewer = viewerFor(a), before = state(a);
        await expect(a.modifyParts(0, viewer)).rejects.toThrow();
        expect(viewer.removeEntity).not.toHaveBeenCalled();
        expect([...viewer.visible]).toEqual([0]);
        expect(state(a)).toEqual(before);
    });

    it('stops without touching the viewer when model removal returns false', async () => {
        const a = assembly();
        a.placeFirstPart('A');
        const viewer = viewerFor(a), before = state(a);
        vi.spyOn(a, 'removePartFromAggregation').mockReturnValue(false);
        await a.modifyParts(0, viewer);
        expect(viewer.removeEntity).not.toHaveBeenCalled();
        expect(state(a)).toEqual(before);
    });

    it('invalidates a Field queue on shrink and supports valid subsequent growth', async () => {
        const source = fieldAssembly();
        source.aggregate_field(3);
        const a = remap(source, [0, 1, 2], false, [2, 1, 0]);
        a.recomputeAggregationQueue();
        const viewer = viewerFor(a);
        await a.modifyParts(1, viewer);
        expect(a.getParts().map(p => p.id)).toEqual([0]);
        expect([...viewer.visible]).toEqual([0]);
        expect(a._fieldQueueDirty).toBe(true);
        expect(a.aggregate_field(1)).toBe(true);
        expect(a.getParts().map(p => p.id)).toEqual([0, 3]);
        roundtrip(a);
    });

    it('keeps no-op, ordinary growth/shrink and stopped-growth viewer behavior', async () => {
        const a = assembly();
        await a.modifyParts(0);
        a.placeFirstPart('A');
        a.setActivePartTypes(['B']);
        const viewer = viewerFor(a);
        await a.modifyParts(1);
        await a.modifyParts(3, viewer);
        expect(a.getParts()).toHaveLength(3);
        expect(viewer.visible.size).toBe(3);
        await a.modifyParts(1, viewer);
        expect([...viewer.visible]).toEqual(a.getParts().map(p => p.id));
        a.setActivePartTypes([]);
        await a.modifyParts(0, viewer);
        await a.modifyParts(1, viewer);
        expect(a.getParts()).toHaveLength(0);
        expect(viewer.visible.size).toBe(0);
        roundtrip(a);
    });
});
