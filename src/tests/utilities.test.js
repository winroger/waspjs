import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { transformToData, transformFromData } from '../core/transport/matrixData.js';
import { generateRules } from '../operations/generateRules.js';
import { Rule } from '../core/rule.js';
import { Collider } from '../core/collider.js';
describe('transform helpers', () => {
  it('round-trips a matrix with transformToData/transformFromData', () => {
    const matrix = new THREE.Matrix4().set(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
    const data = transformToData(matrix);
    const restored = transformFromData(data);
    expect(restored.elements).toEqual(matrix.elements);
  });
});
describe('generateRules', () => {
  const parts = [
    {
      name: 'A',
      connections: [
        { id: 0, type: 'x' },
        { id: 1, type: 'y' },
      ],
    },
    {
      name: 'B',
      connections: [
        { id: 0, type: 'x' },
        { id: 1, type: 'y' },
      ],
    },
  ];
  it('generates type-aware rules when useTypes is true', () => {
    const rules = generateRules({
      parts,
      selfPart: true,
      selfConnection: true,
      useTypes: true,
    }).value;
    expect(rules.length).toBe(8);
    rules.forEach((rule) => expect(rule).toBeInstanceOf(Rule));
  });
  it('takes one options object and applies GH defaults to omitted or null flags', () => {
    const defaults = generateRules({ parts }).value.map((rule) => rule.toData());
    expect(defaults).toHaveLength(16);
    expect(
      generateRules({ parts, selfPart: null, useTypes: null, grammar: null }).value.map((rule) =>
        rule.toData()
      )
    ).toEqual(defaults);
    expect(generateRules({ parts, grammar: ['x>y'] }).value).toHaveLength(4);
    expect(generateRules(parts).diagnostics.map(({ code }) => code)).toEqual(['invalid_options']);
    expect(generateRules({ parts, self: true })).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unsupported_option', path: 'self' }],
    });
  });
});
describe('collider bounds checks', () => {
  function makeMesh(offsetX = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    mesh.position.set(offsetX, 0, 0);
    mesh.updateMatrixWorld(true);
    return mesh;
  }
  it('detects overlapping meshes in checkCollisionsWithParts', () => {
    const collider = new Collider([makeMesh(0)], false, false, [], []);
    const parts = [{ collider: new Collider([makeMesh(0.25)], false, false, [], []) }];
    expect(collider.checkCollisionsWithParts(parts)).toBe(true);
  });
  it('does not report collision for separated meshes in checkCollisionsById', () => {
    const collider = new Collider([makeMesh(0)], false, false, [], []);
    const parts = [{ collider: new Collider([makeMesh(5)], false, false, [], []) }];
    expect(collider.checkCollisionsById(parts, [0])).toBe(false);
  });
});
