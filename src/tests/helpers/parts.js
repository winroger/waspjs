/** WaspJS tests — synthetic box Parts and the shared GH rules corpus Parts; no manufacturer data. */
import { BoxGeometry, Mesh, Vector3 } from 'three';
import { Attribute, Collider, Connection, Part, Plane, Rule } from '../../index.js';
import corpus from '../fixtures/gh-rules-cases.json';
import { clone } from './data.js';

/**
 * A 0.5-unit box with `socket` connections at x = ∓length/2 facing outward along X
 * (connection 0 at -X, the last at +X), a collider copy of its mesh and one static
 * Dictionary attribute. `hasRotatedVariants` adds a quarter-turn variant per face.
 */
export function boxPart(name = 'A', { length = 2, hasRotatedVariants = false } = {}) {
  const mesh = new Mesh(new BoxGeometry(0.5, 0.5, 0.5));
  const angles = hasRotatedVariants ? [0, Math.PI / 2] : [0];
  const connections = [-1, 1].flatMap((side) =>
    angles.map((angle) => {
      const xAxis = new Vector3(0, Math.cos(angle), Math.sin(angle));
      const origin = new Vector3((side * length) / 2, 0, 0);
      return new Connection(new Plane(origin, xAxis, new Vector3(side, 0, 0)), 'socket', name, 0);
    })
  );
  return new Part(name, mesh, connections, new Collider([mesh.clone()]), [
    new Attribute('note', [{ type: 'Dictionary', valid: true, value: { label: 'owned' } }], false),
  ]);
}

/** Base Parts A–D of the GH rules corpus, read from fresh record copies. */
export const corpusParts = () => corpus.parts.map((data) => Part.fromData(clone(data)));

/** The GH rules corpus Rules. */
export const corpusRules = () => corpus.rules.map(Rule.fromData);
