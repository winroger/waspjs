/**
 * WaspJS — sampled scalar Fields in model coordinates.
 * Upstream module: src/wasp/field/field.py. Tensor fields and remasking are excluded.
 */
import { ModelError } from '../contracts/results.js';

import * as THREE from 'three';
import { Plane } from './plane.js';
import { fieldInputsFromData } from './transport/fieldData.js';
import { meshToData } from './transport/meshData.js';
import { copyMesh } from './geometry/meshes.js';
import { assertPositiveRigidTransform } from './geometry/transforms.js';

const worldPlane = () =>
  new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));

/** Regular scalar grid. Points, plane, values and boundary meshes are independently owned. */
export class Field {
  /**
   * Accepts prepared inputs; checked authoring belongs to Field Operations.
   * Points must follow X-fastest, then Y, then Z order on the supplied plane.
   * Values are baked samples; zero-valued boundary masks are not hard constraints.
   * @param {string|null} name
   * @param {THREE.Vector3[]} pts Model-coordinate sample points
   * @param {number[]} count Positive integer XYZ sample counts
   * @param {number} resolution Positive spacing in model units
   * @param {Plane} [plane] Grid frame, with origin at the first sample
   * @param {number[]} [values=[]] Empty for an unpopulated grid
   * @param {THREE.Mesh[]} [boundaries=[]] Retained mesh metadata; not remasked
   * @throws {Error} Nonempty samples are invalid/unsupported
   */
  constructor(name, pts, count, resolution, plane = worldPlane(), values = [], boundaries = []) {
    this.name = name;
    this.resolution = resolution;
    this.plane = plane.clone();
    [this.xCount, this.yCount, this.zCount] = count;
    this.pts = pts.map((p) => p.clone());
    this.boundaries = boundaries.map(copyMesh);
    this.vals = [];
    this.isTensorField = false;
    this.revision = 0;
    this._extraData = {};
    if (values.length) this.setValues(values);
  }

  /** @param {object} data GH Field record @returns {Field} Independent runtime model */
  static fromData(data) {
    const { pts, plane, boundaries } = fieldInputsFromData(data);
    const field = new Field(
      data.name,
      pts,
      data.count,
      data.resolution,
      plane,
      data.values,
      boundaries
    );
    const known = new Set(['name', 'pts', 'count', 'resolution', 'plane', 'values', 'boundaries']);
    field._extraData = globalThis.structuredClone(
      Object.fromEntries(Object.entries(data).filter(([key]) => !known.has(key)))
    );
    return field;
  }

  /** @returns {object} Independent scalar GH transport record, including baked values */
  toData() {
    return {
      ...globalThis.structuredClone(this._extraData),
      name: this.name,
      pts: this.returnPtsList(),
      count: this.returnCountVec(),
      resolution: this.resolution,
      plane: this.plane.toData(),
      values: this.returnValuesList(),
      boundaries: this.boundaries.map(meshToData),
    };
  }

  /** @returns {Field} Independent geometry/metadata; materials keep Three.js sharing semantics */
  copy() {
    const result = new Field(
      this.name,
      this.pts,
      this.returnCountVec(),
      this.resolution,
      this.plane,
      this.returnValuesList(),
      this.boundaries
    );
    result._extraData = globalThis.structuredClone(this._extraData);
    return result;
  }

  /** @returns {number[]} XYZ sample counts */
  returnCountVec() {
    return [this.xCount, this.yCount, this.zCount];
  }

  /** @returns {number[][]} Independent model-coordinate points */
  returnPtsList() {
    return this.pts.map((p) => p.toArray());
  }

  /** @returns {number[]} Independent X-fastest flattened samples; [] for an empty grid */
  returnValuesList() {
    return this.vals.flat(2);
  }

  /**
   * Replace all samples atomically. GH-Wasp difference: replace, not append;
   * tensors/nonfinite values fail, and boundary remasking is explicitly unsupported.
   * @param {number[]} values Exactly one finite scalar per grid point
   * @param {boolean} [useBoundaries=false] Reserved; true throws
   * @throws {Error} Samples are invalid or remasking was requested
   */
  setValues(values, useBoundaries = false) {
    if (useBoundaries)
      throw new ModelError('Field boundary remasking is not implemented; import baked values');
    if (!Array.isArray(values) || values.length !== this.pts.length)
      throw new ModelError(
        'Field requires one finite scalar per point; tensor fields are not implemented'
      );
    for (let i = 0; i < values.length; i++) {
      if (!Number.isFinite(values[i]))
        throw new ModelError(
          'Field requires one finite scalar per point; tensor fields are not implemented'
        );
    }
    const next = [];
    for (let z = 0; z < this.zCount; z++) {
      next.push([]);
      for (let y = 0; y < this.yCount; y++) {
        const offset = (z * this.yCount + y) * this.xCount;
        next[z].push(values.slice(offset, offset + this.xCount));
      }
    }
    this.vals = next;
    this.revision++;
  }

  /** @internal Map model coordinates to sample coordinates, snapping roundoff at grid nodes. */
  _coordinates(point) {
    if (!point?.isVector3 || !point.toArray().every(Number.isFinite))
      throw new ModelError('Invalid Field query point');
    const relative = point.clone().sub(this.plane.origin);
    return [this.plane.xAxis, this.plane.yAxis, this.plane.zAxis].map((axis) => {
      const value = relative.dot(axis) / this.resolution;
      const integer = Math.round(value);
      return Math.abs(value - integer) <= 128 * Number.EPSILON * Math.max(1, Math.abs(value))
        ? integer
        : value;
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
    if (coordinates.some((v, i) => v < 0 || v > counts[i] - 1))
      throw new ModelError('Point is outside the Field sample box');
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
  _requireValues() {
    if (!this.vals.length) throw new ModelError('Field has no scalar values');
  }

  /**
   * Transform an independent copy with a positive rigid model-space matrix.
   * Resolution and scalar values stay unchanged; boundaries move without remasking.
   * @param {THREE.Matrix4} transform
   * @returns {Field}
   */
  transform(transform) {
    assertPositiveRigidTransform(transform, 'Field geometry');
    const boundaries = this.boundaries.map((mesh) => {
      const copy = copyMesh(mesh);
      copy.applyMatrix4(transform);
      return copy;
    });
    const result = new Field(
      this.name,
      this.pts.map((p) => p.clone().applyMatrix4(transform)),
      this.returnCountVec(),
      this.resolution,
      this.plane.applyMatrix4onPlane(transform),
      this.returnValuesList(),
      boundaries
    );
    result._extraData = globalThis.structuredClone(this._extraData);
    return result;
  }
}
