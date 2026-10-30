/**
 * WaspJS — sampled scalar Fields in model coordinates.
 * Upstream module: src/wasp/field/field.py. Tensor fields and remasking are excluded.
 */
import * as THREE from 'three';
import { Plane } from './plane.js';
import { meshFromData, meshToData, copyMesh, assertPositiveRigidTransform } from './utilities.js';

const worldPlane = () => new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));

/** Regular scalar grid. Points, plane, values and boundary meshes are independently owned. */
export class Field {
    /**
     * Points must follow X-fastest, then Y, then Z order on the supplied plane.
     * Values are baked samples; zero-valued boundary masks are not hard constraints.
     * @param {string|null} name
     * @param {THREE.Vector3[]} pts Model-coordinate sample points
     * @param {number[]} count Positive integer XYZ sample counts
     * @param {number} resolution Positive spacing in model units
     * @param {Plane} [plane] Grid frame, with origin at the first sample
     * @param {number[]} [values=[]] Empty for an unpopulated grid
     * @param {THREE.Mesh[]} [boundaries=[]] Retained mesh metadata; not remasked
     * @throws {Error} The grid, scalar values or frame is invalid/unsupported
     */
    constructor(name, pts, count, resolution, plane = worldPlane(), values = [], boundaries = []) {
        if (name !== null && (typeof name !== 'string' || !name.length)) throw new Error('Field name must be a nonempty string or null');
        if (!Array.isArray(count) || count.length !== 3 || count.some(n => !Number.isSafeInteger(n) || n < 1)
            || !Number.isSafeInteger(count.reduce((a, b) => a * b, 1))) throw new Error('Invalid Field XYZ counts');
        if (!Number.isFinite(resolution) || resolution <= 0) throw new Error('Field resolution must be positive');
        if (!(plane instanceof Plane)) throw new Error('Field requires a Plane');
        if (!Array.isArray(pts) || pts.length !== count[0] * count[1] * count[2]
            || pts.some(p => !p?.isVector3 || !p.toArray().every(Number.isFinite))) throw new Error('Field point/count mismatch');
        if (!Array.isArray(boundaries) || boundaries.some(mesh => !mesh?.isMesh)) throw new Error('Field boundaries must be meshes');
        this.name = name;
        this.resolution = resolution;
        this.plane = plane.clone();
        [this.x_count, this.y_count, this.z_count] = count;
        this.pts = pts.map(p => p.clone());
        this.boundaries = boundaries.map(copyMesh);
        this.vals = [];
        this.is_tensor_field = false;
        this.revision = 0;
        this._extraData = {};
        // GH-Wasp difference: reject inconsistent grids rather than sampling unrelated points.
        const tolerance = Math.max(1, resolution * Math.max(...count)) * 1e-8;
        for (let i = 0; i < this.pts.length; i++) {
            const expected = this.pointAt(i % this.x_count, Math.floor(i / this.x_count) % this.y_count, Math.floor(i / (this.x_count * this.y_count)));
            if (expected.distanceTo(this.pts[i]) > tolerance) throw new Error('Field points do not match its regular grid/plane');
        }
        if (!Array.isArray(values)) throw new Error('Field values must be an array');
        if (values.length) this.setValues(values);
    }

    /** @param {object} data GH Field record @returns {Field} Independent runtime model */
    static fromData(data) {
        if (!Array.isArray(data?.pts) || data.pts.some(p => !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))) throw new Error('Invalid Field points');
        if (!Array.isArray(data.values) || !Array.isArray(data.boundaries)) throw new Error('Invalid Field values/boundaries');
        const field = new Field(data.name, data.pts.map(p => new THREE.Vector3(...p)), data.count, data.resolution,
            Plane.fromData(data.plane), data.values, data.boundaries.map(meshFromData));
        const known = new Set(['name', 'pts', 'count', 'resolution', 'plane', 'values', 'boundaries']);
        field._extraData = globalThis.structuredClone(Object.fromEntries(Object.entries(data).filter(([key]) => !known.has(key))));
        return field;
    }

    /** @returns {object} Independent scalar GH transport record, including baked values */
    toData() {
        return { ...globalThis.structuredClone(this._extraData), name: this.name, pts: this.returnPtsList(),
            count: this.returnCountVec(), resolution: this.resolution, plane: this.plane.toData(),
            values: this.returnValuesList(), boundaries: this.boundaries.map(meshToData) };
    }

    /** @returns {Field} Deep copy of geometry and transport metadata */
    copy() { return Field.fromData(this.toData()); }

    /** @returns {number[]} XYZ sample counts */
    returnCountVec() { return [this.x_count, this.y_count, this.z_count]; }

    /** @returns {number[][]} Independent model-coordinate points */
    returnPtsList() { return this.pts.map(p => p.toArray()); }

    /** @returns {number[]} Independent X-fastest flattened samples; [] for an empty grid */
    returnValuesList() { return this.vals.flat(2); }

    /**
     * Replace all samples atomically. GH-Wasp difference: replace, not append;
     * tensors/nonfinite values fail, and boundary remasking is explicitly unsupported.
     * @param {number[]} values Exactly one finite scalar per grid point
     * @param {boolean} [useBoundaries=false] Reserved; true throws
     * @throws {Error} Samples are invalid or remasking was requested
     */
    setValues(values, useBoundaries = false) {
        if (useBoundaries) throw new Error('Field boundary remasking is not implemented; import baked values');
        if (!Array.isArray(values) || values.length !== this.pts.length || values.some(v => !Number.isFinite(v))) throw new Error('Field requires one finite scalar per point; tensor fields are not implemented');
        const next = [];
        for (let z = 0; z < this.z_count; z++) {
            next.push([]);
            for (let y = 0; y < this.y_count; y++) {
                const offset = (z * this.y_count + y) * this.x_count;
                next[z].push(values.slice(offset, offset + this.x_count));
            }
        }
        this.vals = next;
        this.revision++;
    }

    /** @internal Grid-index position; used to validate regular sampled data. */
    pointAt(x, y, z) {
        return this.plane.origin.clone().addScaledVector(this.plane.xaxis, x * this.resolution)
            .addScaledVector(this.plane.yaxis, y * this.resolution).addScaledVector(this.plane.zaxis, z * this.resolution);
    }

    /** @internal Map model coordinates to sample coordinates, snapping roundoff at grid nodes. */
    _coordinates(point) {
        if (!point?.isVector3 || !point.toArray().every(Number.isFinite)) throw new Error('Invalid Field query point');
        const relative = point.clone().sub(this.plane.origin);
        return [this.plane.xaxis, this.plane.yaxis, this.plane.zaxis].map(axis => {
            const value = relative.dot(axis) / this.resolution;
            const integer = Math.round(value);
            return Math.abs(value - integer) <= 128 * Number.EPSILON * Math.max(1, Math.abs(value)) ? integer : value;
        });
    }

    /** @param {THREE.Vector3} point @returns {boolean} In the oriented sample box, including its boundary */
    contains(point) {
        const counts = this.returnCountVec();
        return this._coordinates(point).every((v, i) => v >= 0 && v <= counts[i] - 1);
    }

    /**
     * Floor lookup in grid-plane coordinates, not interpolation or nearest rounding.
     * GH-Wasp difference: out-of-box queries throw instead of Python negative wrapping.
     * @param {THREE.Vector3} point
     * @returns {number}
     * @throws {Error} The grid has no values or the point is outside it
     */
    returnPtVal(point) {
        this._requireValues();
        const coordinates = this._coordinates(point);
        const counts = this.returnCountVec();
        if (coordinates.some((v, i) => v < 0 || v > counts[i] - 1)) throw new Error('Point is outside the Field sample box');
        const [x, y, z] = coordinates.map(Math.floor);
        return this.vals[z][y][x];
    }

    /**
     * Return a grid-oriented Plane at the first maximum in X-fastest order.
     * GH-Wasp difference: supports negative maxima, without the upstream -1 sentinel.
     * @returns {Plane}
     * @throws {Error} The Field has no samples
     */
    returnHighestPt() {
        this._requireValues();
        const values = this.returnValuesList();
        let best = 0;
        for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
        const result = this.plane.clone();
        result.origin.copy(this.pts[best]);
        return result;
    }

    /** @internal Empty grids can be transported, but cannot drive growth. */
    _requireValues() { if (!this.vals.length) throw new Error('Field has no scalar values'); }

    /**
     * Transform an independent copy with a positive rigid model-space matrix.
     * Resolution and scalar values stay unchanged; boundaries move without remasking.
     * @param {THREE.Matrix4} transform
     * @returns {Field}
     */
    transform(transform) {
        assertPositiveRigidTransform(transform, 'Field geometry');
        const boundaries = this.boundaries.map(mesh => {
            const copy = copyMesh(mesh);
            copy.applyMatrix4(transform);
            return copy;
        });
        const result = new Field(this.name, this.pts.map(p => p.clone().applyMatrix4(transform)), this.returnCountVec(), this.resolution,
            this.plane.applyMatrix4onPlane(transform), this.returnValuesList(), boundaries);
        result._extraData = globalThis.structuredClone(this._extraData);
        return result;
    }
}
