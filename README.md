# WaspJS

<p align="center">
  <a href="https://www.npmjs.com/package/webwaspjs"><img src="https://img.shields.io/npm/v/webwaspjs.svg" alt="npm version"></a>
  <a href="https://github.com/winroger/waspjs/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winroger/waspjs/ci.yml?branch=main" alt="CI status"></a>
  <a href="https://github.com/winroger/waspjs/blob/main/LICENSE.txt"><img src="https://img.shields.io/github/license/winroger/waspjs.svg" alt="license"></a>
</p>

`webwaspjs` loads, grows, edits and saves [Wasp](https://github.com/ar0551/Wasp)
discrete assemblies in JavaScript. It reads aggregations exported from Grasshopper,
exposes their Parts and connection graph, and continues placement in the browser
or Node.js. Your application owns files, storage, UI, selection and undo.

## Install

```sh
npm install webwaspjs three@^0.169.0
```

Three.js is a peer dependency. ESM and CommonJS builds with TypeScript declarations
are included; TypeScript projects also need `@types/three@^0.169.0`. The optional
viewer needs a browser with WebGL; everything else also runs in Node.js 18+.

## Load an aggregation

```js
import { importAggregation } from 'webwaspjs';

const data = await (await fetch('/aggregation.json')).json();
const { value: assembly, diagnostics } = importAggregation({ format: 'core', data });

if (assembly === null) throw new Error(diagnostics.map((d) => d.message).join('\n'));
console.log(assembly.getParts().length, 'placed Parts');
```

Checked functions and fallible actions return `{ value, diagnostics }`. `value` is
`null` on error; warnings can accompany a valid result. Each diagnostic has
`severity`, `code`, `path` and `message`. Constructors and `fromData` readers expect
prepared input and throw `ModelError` (with `code` and `path`) instead.

## Display it

Each placed Part exposes its model-coordinate mesh as `part.geo`, so any Three.js
renderer works. A minimal Z-up viewer is included:

```js
import { Visualizer } from 'webwaspjs';

const viewer = new Visualizer('#wasp-viewer');
for (const part of assembly.getParts()) viewer.addEntity(part);
// viewer.dispose() on unmount
```

## Grow and edit

| Task                             | `Aggregation` method                                                      |
| -------------------------------- | ------------------------------------------------------------------------- |
| Placed Parts / base definitions  | `getParts()`, `getBaseParts()`                                            |
| Open slots, candidate placements | `getOpenConnections()`, `getValidPlacementsForPart(name)`, `…AtParent`    |
| Place                            | `placeFirstPart(name)`, `placePartAtConnection(...)`, `placeDetachedPart` |
| Random growth                    | `aggregateRandom(count)`, `setActivePartTypes(names)`                     |
| Remove                           | `removePartFromAggregation(id)` (with descendants), `removePartOnly(id)`  |
| Detach, move, attach             | `disconnectPart`, `transformComponents`, `attachComponent`                |
| Copy and paste                   | `extractFragment(ids)`, `insertFragment(fragment, delta)`                 |
| Rebuild under given IDs          | `placeParts([{ id, name, transform } or { id, name, parent, … }])`        |
| Inspect                          | `getComponentIds`, `getCollisionReport()`, `getConnectionContacts()`      |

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
const { value: growth } = assembly.aggregateRandom(10); // { requested, added, completed, reason }
```

Rules and collisions can limit placement, so always check the result; the renderer is
not updated automatically. Placement and removal change Parts in place; moving or
rejoining components commits atomically with new Part objects, so reacquire them.

## Save

```js
const full = assembly.toData(); // includes placed geometry
const light = assembly.toData(false); // rebuilt from base Parts on load
```

Both are the Grasshopper `Serialize Object` / `Deserialize Object` format; save →
load → save is byte-identical. Compact Grasshopper Save/Load files are not supported.

For project storage and undo, a **placement record** keeps only placed poses, joints,
open slots and the ID counter, and refers to the base Parts and rules by their
`definitionFingerprint` instead of embedding them:

```js
import { Aggregation, importAggregation } from 'webwaspjs';

const catalog = Aggregation.fromData(catalogData); // base Parts and rules, loaded once
const project = new Aggregation('Project 1', catalog.getBaseParts(), catalog.rules);
project.aggregateRandom(5);

const record = project.toPlacementData(); // plain JSON, format 'waspjs.placement' v1
const revision = record.definitions.fingerprint; // 'sha256:…', to pick the catalog later
const { value: restored } = importAggregation({
  format: 'placement',
  data: record,
  definitions: catalog,
});
```

Hashing a very large catalog takes a moment. If you stored the fingerprint when the
catalog was published, `setDefinitionFingerprint(catalog, storedFingerprint)` lets
placement records reuse it instead of hashing again.

A record loads only against definitions with the same fingerprint (`definition_mismatch`
otherwise) and never reuses IDs; a Full/Light reload continues after the highest placed
ID. The project wrapper (name, owner, catalog version, prices) belongs to the app.

## Validate, copy and scale

`validateAggregationData(data)` checks a Full/Light upload with the readers' own guards,
without building meshes, and returns every problem as diagnostics; reject it when one
has `severity: 'error'`. `validatePlacedState(assembly)` reports inconsistent IDs, slots,
parent links or graph edges after an app changed `aggregatedParts` or `graph` directly.

```js
const draft = Aggregation.fromPlacementData(assembly.toPlacementData(), assembly);
draft.collisionPolicy = 'off'; // accept colliding placements …
const collisions = draft.getCollisionReport(); // … and highlight them instead
const contacts = draft.getConnectionContacts({ checkRules: true }); // touching, unjoined slots
```

A copy shares its definitions' base Parts and rules. `assembly.ruleIndex` is built once
per rules array and rebuilt when a Rule in it is replaced: pass it to
`part.resetPart(...)` or `connection.generateRulesTable(...)`, or call
`ruleIndex.hasRule(...)`, instead of rescanning large rule sets. Freeze the rules array
of a shared catalog (`Object.freeze(rules)`) so that repeated `ruleIndex` access is instant.
`assembly.nextId` (forward only) is the next Part ID. `generateRules({ parts })` builds
directed rules like the GH Rules Generator.

## Supported scope

WaspJS works with existing datasets; it does not author them. It supports the GH-Wasp
**0.7.003** subset of Mode 0 placement and growth, directed rules, Parts, connections,
colliders, graph state and Attributes (Point, Line, Plane and Mesh values follow
placement). Scalar Fields, PartCatalog inventory, global constraints and the stored
mode pass through Full/Light unchanged without being evaluated, so placement always
behaves as Mode 0. AdvancedPart records load as Parts (a kept `add_collider` moves
with the Part but is not checked); SmartAttribute records keep their connections and
mask unevaluated. `importAggregation` warns about such data (`feature_not_supported`).

Not supported: compact Grasshopper Save/Load files, dataset authoring, graph grammars
and DisCo; native `RhinoCommonObject` attribute values are omitted. Units are model
units without scaling; collision tests check mesh surfaces, not solid containment.

## Development

```sh
npm ci && npm test
npm run lint && npm run format:check && npm run build
```

Report reproducible issues in the [issue tracker](https://github.com/winroger/waspjs/issues).
Related: [Wasp Atlas Explorer](https://github.com/Wasp-Framework/Wasp-Atlas-Explorer).

## Credits and license

Roger Winkler — [rogerwinkler.de](https://www.rogerwinkler.de). Based on
[Wasp](https://github.com/ar0551/Wasp) by Andrea Rossi. MIT, see [LICENSE.txt](LICENSE.txt).
