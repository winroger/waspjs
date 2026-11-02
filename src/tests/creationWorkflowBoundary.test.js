/** Checked workflows and reusable validators; direct core retains its prepared-input contract. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Part, Connection, Collider, Plane, createPart, createConnectionsFromPlanes } from '../index.js';
import { validatePartCreation } from '../validation/parts.js';
import { validateConnectionsFromPlanes } from '../validation/connections.js';

const frame = () => new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
function inputs() {
    const geometry = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    return { name: 'Checked', geometry, collider: new Collider([geometry]),
        connections: [new Connection(frame(), 'end', 'Original', 23)],
        attributes: [{ vendor: { label: 'preserved' } }], tolerance: 0.002 };
}

describe('explicit validation and prepared core boundaries', () => {
    it('validates Part inputs independently without assigning owners or editing buffers/metadata', () => {
        const options = inputs();
        const before = options.connections[0].toData();
        const positions = Array.from(options.geometry.geometry.attributes.position.array);
        const checked = validatePartCreation(options);
        expect(checked.diagnostics).toEqual([]);
        expect(options.connections[0].toData()).toEqual(before);
        expect(Array.from(options.geometry.geometry.attributes.position.array)).toEqual(positions);
        expect(options.attributes).toEqual([{ vendor: { label: 'preserved' } }]);
    });
    it('collects independent invalid geometry, connection, collider and tolerance inputs before construction', () => {
        const options = inputs();
        options.geometry.geometry.index.setX(0, 9999);
        options.connections.push(null);
        options.collider.multiple = 'wrong';
        options.tolerance = 0;
        const checked = validatePartCreation(options);
        expect(checked.diagnostics.map(d => d.path)).toEqual([
            'geometry.geometry.index[0]', 'connections[1]',
            'collider.geometry[0].geometry.index[0]', 'collider', 'tolerance',
        ]);
        expect(options.connections[0].part).toBe('Original');
    });
    it('reports connection validation before core cloning could normalize a corrupted frame', () => {
        const options = inputs(); options.connections[0].flip_pln.yaxis.set(0, 0, 0);
        const result = createPart(options);
        expect(result.value).toBeNull();
        expect(result.diagnostics[0]).toMatchObject({ code: 'invalid_frame', path: 'connections[0].flip_plane' });
        expect(options.connections[0].part).toBe('Original');
    });
    it('allows readonly source owner fields because the Operation constructs independent connections', () => {
        const options = inputs(); Object.freeze(options.connections[0]);
        const result = createPart(options);
        expect(result.value).toBeInstanceOf(Part);
        expect(result.value.connections[0].part).toBe('Checked');
        expect(options.connections[0].part).toBe('Original');
        expect(options.connections[0].id).toBe(23);
    });
    it('revalidates public geometry edits without relying on needsUpdate/version flags', () => {
        const options = inputs(); expect(createPart(options).value).toBeInstanceOf(Part);
        options.geometry.geometry.attributes.position.setX(0, NaN);
        const result = createPart(options);
        expect(result.value).toBeNull(); expect(result.diagnostics[0].code).toBe('invalid_vertex');
    });
    it('rejects XYZ-shaped frame vectors explicitly in the checked path', () => {
        const plane = frame(); plane.origin = { x: 0, y: 0, z: 0 };
        expect(validateConnectionsFromPlanes([plane], [])[0]).toMatchObject({ code: 'invalid_vector', path: 'planes[0].origin' });
        expect(createConnectionsFromPlanes({ planes: [plane] }).value).toBeNull();
    });
    it('keeps direct prepared-core ownership, names and dimensions distinct from authoring policies', () => {
        const options = inputs();
        const direct = new Part('Legacy_Name', options.geometry, options.connections, options.collider, [], 7);
        expect(direct.name).toBe('Legacy_Name'); expect(direct.dim).toBe(7);
        expect(direct.geo).toBe(options.geometry); expect(direct.connections[0]).toBe(options.connections[0]);
        expect(options.connections[0].part).toBe('Legacy_Name');
        expect(createPart({ ...inputs(), name: 'Legacy_Name' }).value).toBeNull();
    });
    it('returns no result or input mutation when finite inputs exceed centroid/radius arithmetic', () => {
        const options = inputs();
        const huge = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position',
            new THREE.BufferAttribute(new Float64Array([1e200, 0, 0, 0, 1e200, 0, 0, 0, 1e200]), 3)));
        options.geometry = huge; options.collider = huge;
        const result = createPart(options);
        expect(result.value).toBeNull();
        expect(options.connections[0].part).toBe('Original');
    });
});
