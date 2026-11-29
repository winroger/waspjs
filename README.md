# WaspJS

<p align="center">
  <a href="https://www.npmjs.com/package/webwaspjs">
    <img src="https://img.shields.io/npm/v/webwaspjs.svg" alt="npm version">
  </a>
  <a href="https://github.com/winroger/waspjs/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/winroger/waspjs/ci.yml?branch=main" alt="CI status">
  </a>
  <a href="https://github.com/winroger/waspjs/blob/main/LICENSE.txt">
    <img src="https://img.shields.io/github/license/winroger/waspjs.svg" alt="license">
  </a>
</p>

`webwaspjs` loads, grows, edits and exports [Wasp](https://github.com/ar0551/Wasp)
discrete assemblies in JavaScript. It reads aggregations exported from Grasshopper,
exposes their Parts and connection graph, and continues placement in the browser
or Node.js. Your application owns files, UI, selection and undo.

## Install

```sh
npm install webwaspjs three@^0.169.0
```

Three.js is a peer dependency. ESM and CommonJS builds are included. The optional
viewer needs a browser with WebGL; everything else also runs in Node.js 18+.

## Load an aggregation

```js
import { importAggregation } from 'webwaspjs';

const data = await (await fetch('/aggregation.json')).json();
const { value: assembly, diagnostics } = importAggregation({ format: 'core', data });

if (assembly === null) throw new Error(diagnostics.map((d) => d.message).join('\n'));
console.log(assembly.getParts().length, 'placed Parts');
```

Checked functions return `{ value, diagnostics }`. `value` is `null` on error;
warnings can accompany a valid result. Each diagnostic has `severity`, `code`,
`path` and `message`.

## Display it

Each placed Part exposes its mesh in model coordinates as `part.geo`, so any
Three.js renderer works. A minimal Z-up viewer is included:

```js
import { Visualizer } from 'webwaspjs';

const viewer = new Visualizer('#wasp-viewer');
for (const part of assembly.getParts()) viewer.addEntity(part);
// viewer.dispose() on unmount
```

## Grow and edit

| Task                          | API                                                           |
| ----------------------------- | ------------------------------------------------------------- |
| Placed Parts / definitions    | `getParts()`, `getBaseParts()`                                |
| Open connections              | `getOpenConnections()`                                        |
| Valid placements for a type   | `getValidPlacementsForPart(name)`                             |
| Seed / attach a Part          | `placeFirstPart(name)`, `placePartAtConnection(...)`          |
| Remove a Part and descendants | `removePartFromAggregation(id)`                               |
| Random growth                 | `aggregateRandom(count)`                                      |
| Detach, move, attach          | `disconnectPart`, `transformComponents`, `attachComponent`, … |

```js
const [option] = assembly.getValidPlacementsForPart(assembly.getBaseParts()[0].name);
if (option) {
  const { value: part } = assembly.placePartAtConnection(
    option.parentPartId,
    option.connectionId,
    option.partName,
    option.connectionBId
  );
  if (part) viewer.addEntity(part);
}
```

Rules and collisions can limit placement, so always check the result.
The renderer is not updated automatically.

## Save

```js
const full = assembly.toData(); // includes placed geometry
const light = assembly.toData(false); // rebuilt from base Parts on load
```

Both are the Grasshopper `Serialize Object` / `Deserialize Object` format. Compact
Grasshopper Save/Load files are not supported.

For project storage, a WaspJS placement record keeps only placed poses, joints and the
ID counter, and refers to the base Parts and rules by fingerprint:

```js
const catalog = Aggregation.fromData(catalogData); // load the definitions once
const record = assembly.toPlacementData(); // { format: 'waspjs.placement', version: 1, ... }
const restored = Aggregation.fromPlacementData(record, catalog);
```

## Supported scope

WaspJS works with existing datasets; it does not author them. It supports the GH-Wasp
**0.7.003** subset of Mode 0 placement and growth, directed rules, Parts, connections,
colliders, graph state and Attributes, plus `generateRules`. Scalar Fields, PartCatalog
inventory, global constraints, the stored mode, AdvancedParts and SmartAttributes are
kept and written back unchanged, but not evaluated; placement always behaves as Mode 0.
Graph grammars and DisCo are not supported. Units are model units without scaling;
collision tests check mesh surfaces, not solid containment.

## Development

```sh
npm ci
npm test
npm run lint && npm run format:check && npm run build
```

Report reproducible issues in the [issue tracker](https://github.com/winroger/waspjs/issues).
Related: [Wasp Atlas Explorer](https://github.com/Wasp-Framework/Wasp-Atlas-Explorer).

## Credits and license

Roger Winkler — [rogerwinkler.de](https://www.rogerwinkler.de). Based on
[Wasp](https://github.com/ar0551/Wasp) by Andrea Rossi. MIT, see [LICENSE.txt](LICENSE.txt).
