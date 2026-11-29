/** WaspJS tests — byte-stable frame and Full/Light serialization round trips. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Aggregation, ModelError, Plane } from '../index.js';
import stick from './fixtures/examples/example_stick/aggregation.json';

const clone = (value) => globalThis.structuredClone(value);
const rotation = (x, y, z) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z));
const grownStick = () => {
  const aggregation = Aggregation.fromData({
    ...clone(stick),
    aggregated_parts: {},
    aggregated_parts_sequence: [],
    graph: {},
    rnd_seed: 7,
  });
  expect(aggregation.aggregateRandom(20).value.added).toBe(20);
  return aggregation;
};

describe('deterministic plane data', () => {
  it.each([
    [0.3, -1.1, 2.4],
    [Math.PI / 3, Math.PI / 7, -Math.PI / 5],
    [1e-9, 2.5, -0.4],
  ])('makes fromData(toData()) a fixed point after rotation %#', (x, y, z) => {
    const plane = new Plane(
      new THREE.Vector3(1.5, -2, 3.25),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1)
    ).transform(rotation(x, y, z).setPosition(10, 20, 30));
    const data = plane.toData();
    expect(Plane.fromData(clone(data)).toData()).toEqual(data);
    expect(JSON.stringify(Plane.fromData(JSON.parse(JSON.stringify(data))).toData())).toBe(
      JSON.stringify(data)
    );
  });

  it('keeps orthonormal input exactly and orthonormalizes approximate input once', () => {
    const exact = {
      origin: [0, 0, 0],
      xaxis: [0.6, 0.8, 0],
      yaxis: [-0.8, 0.6, 0],
      zaxis: [0, 0, 1],
    };
    expect(Plane.fromData(clone(exact)).toData()).toEqual(exact);

    const approximate = { origin: [0, 0, 0], xaxis: [0.6001, 0.8, 0], yaxis: [-0.8, 0.6, 0] };
    const first = Plane.fromData(approximate).toData();
    expect(first.xaxis).not.toEqual(approximate.xaxis);
    expect(Math.hypot(...first.xaxis)).toBeCloseTo(1, 15);
    expect(Plane.fromData(clone(first)).toData()).toEqual(first);
  });

  it('copies frames exactly and transforms them exactly by the identity', () => {
    const plane = Plane.fromData({
      origin: [1, 2, 3],
      xaxis: [0.36, 0.48, -0.8],
      yaxis: [-0.8, 0.6, 0],
    });
    expect(plane.copy().toData()).toEqual(plane.toData());
    expect(plane.transform(new THREE.Matrix4()).toData()).toEqual(plane.toData());
  });

  it('still rejects degenerate frames', () => {
    expect(() => Plane.fromData({ origin: [0, 0, 0], xaxis: [1, 0, 0], yaxis: [2, 0, 0] })).toThrow(
      ModelError
    );
    expect(
      () => new Plane(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0))
    ).toThrow(ModelError);
  });
});

describe('deterministic Full/Light round trips', () => {
  it.each([
    ['Full', true],
    ['Light', false],
  ])('saves, loads and saves %s data byte-identically', (_label, includeGeometry) => {
    const first = JSON.stringify(grownStick().toData(includeGeometry));
    const second = JSON.stringify(Aggregation.fromData(JSON.parse(first)).toData(includeGeometry));
    expect(second).toBe(first);
  });

  it('writes stored orthonormal definition frames back unchanged', () => {
    const saved = Aggregation.fromData(clone(stick)).toData();
    saved.parts.forEach((part, index) =>
      part.connections.forEach((connection, connectionIndex) =>
        expect(connection.plane).toEqual(
          expect.objectContaining(stick.parts[index].connections[connectionIndex].plane)
        )
      )
    );
  });
});
