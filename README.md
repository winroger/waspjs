# WaspJS

<p align="center">
  <a href="https://www.npmjs.com/package/webwaspjs">
    <img src="https://img.shields.io/npm/v/webwaspjs.svg" alt="npm version">
  </a>
  <a href="https://www.npmjs.com/package/webwaspjs">
    <img src="https://img.shields.io/npm/dm/webwaspjs.svg" alt="npm downloads">
  </a>
  <a href="https://github.com/winroger/waspjs/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/winroger/waspjs/ci.yml?branch=main" alt="CI status">
  </a>
  <a href="https://github.com/winroger/waspjs/blob/main/LICENSE.txt">
    <img src="https://img.shields.io/github/license/winroger/waspjs.svg" alt="license">
  </a>
</p>

`webwaspjs` loads and manipulates [Wasp](https://github.com/ar0551/Wasp)
discrete assemblies in JavaScript. Bring an aggregation exported from Grasshopper
or another producer into your application, inspect its Parts and connection graph,
render it with Three.js, and continue editing or growing it.

The library owns assembly geometry, rules, placement and supported serialization.
Your application owns files, UI, selection, undo and product-specific metadata.

## Install

```sh
npm install webwaspjs three@^0.169.0
```

Three.js is a required peer dependency. Use the supported `^0.169.0` range and a
bundler such as Vite for browser applications. ESM and CommonJS entry points are
available. Core loading and editing also work in Node.js; the optional viewer
requires a browser and WebGL. TypeScript declaration files are not generated.

## Load an aggregation

Start with a parsed Wasp Full or Light core aggregation. Both use `format: 'core'`.
This browser example fetches a dataset, imports it and keeps the resulting model:

```js
import { importAggregation } from 'webwaspjs';

const response = await fetch('/datasets/aggregation.json');
if (!response.ok) throw new Error(`Dataset request failed: ${response.status}`);
const data = await response.json();

const imported = importAggregation({ format: 'core', data });
if (imported.value === null) {
  console.error(imported.diagnostics);
  throw new Error('The aggregation could not be loaded.');
}

const assembly = imported.value;
for (const warning of imported.diagnostics) {
  console.warn(`${warning.code} at ${warning.path}: ${warning.message}`);
}

console.log('Placed Parts:', assembly.getParts().length);
console.log(
  'Available Part types:',
  assembly.getBaseParts().map((part) => part.name)
);
```

For a file upload, obtain `data` with `JSON.parse(await file.text())` instead.
Network and JSON parsing errors belong to your application's load handler.

`importAggregation` returns `{ value, diagnostics }`. An error gives `value: null`;
warnings may accompany a valid Aggregation. Each issue has a severity, code, path
and message. Replace the console/error handling above with your upload panel or
other UI, and review warnings before adopting the result. They can disclose omitted
native values or metadata that the supported reader cannot retain. The input record
stays unchanged.

Handle this result at the import boundary, then keep `assembly` as your application's
runtime model. There is no required unwrapping helper around ordinary model calls.
[Import contracts and supported formats](REFERENCE.md#explicit-serialized-import).

## Display it in your application

You can use your own Three.js renderer: each placed Part exposes its model-coordinate
mesh as `part.geo`. The library also includes a basic Z-up viewer:

```html
<div id="wasp-viewer" style="width: 100%; height: 480px"></div>
```

```js
import { Visualizer } from 'webwaspjs';

const viewer = new Visualizer('#wasp-viewer');
for (const part of assembly.getParts()) viewer.addEntity(part);

// Call viewer.dispose() when the view is unmounted.
```

Placed geometry already includes its placement; rendering it does not require
applying `part.transformation` again. Viewer clones share geometry/materials with
the model. Selection, picking, overlays and UI state belong to your application.
See [viewer integration and resource ownership](REFERENCE.md#visualizer-and-host-integration).

## Inspect and edit the assembly

Use the imported Aggregation directly for model operations:

| Task                                        | API                                              |
| ------------------------------------------- | ------------------------------------------------ |
| Read placed Parts and reusable definitions  | `assembly.getParts()`, `assembly.getBaseParts()` |
| Inspect open attachment slots               | `assembly.getOpenConnections()`                  |
| Preview valid attachments for a type        | `assembly.getValidPlacementsForPart(name)`       |
| Apply an attachment                         | `assembly.placePartAtConnection(...)`            |
| Remove a Part and its dependent descendants | `assembly.removePartFromAggregation(id)`         |
| Attempt random growth                       | `assembly.aggregateRandom(count)`                |

For example, choose an available type and apply one valid attachment:

```js
const basePart = assembly.getBaseParts()[0];
const option = basePart && assembly.getValidPlacementsForPart(basePart.name)[0];

if (option) {
  const placed = assembly.placePartAtConnection(
    option.parentPartId,
    option.connectionId,
    option.partName,
    option.connectionBId
  );
  if (placed.value !== null) {
    console.log('Added Part:', placed.value.id);
    // Add placed.value to your renderer, or call viewer.addEntity(placed.value).
  } else {
    console.warn(placed.diagnostics);
  }
}
```

An empty aggregation can be seeded with `assembly.placeFirstPart(name)`.
Placement and growth return `{ value, diagnostics }`. Placement values are registered
Parts; growth values report requested/added counts, completion and a stop reason. Check actual results because rules, collisions and stock
can limit growth. Model changes do not automatically update a renderer: add/remove
view entities after successful edits. Keep the Aggregation as the owner of graph,
IDs and connection occupancy. [Aggregation API](REFERENCE.md#aggregation-interface).

Assembly editing also supports detached placement, disconnection, component movement
and attachment, exact-selection fragments, authored joint reorientation and atomic
replacement using existing definitions. For example, `assembly.disconnectPart(id)`
returns the detached root in its checked result while retaining both components at
their world poses. These methods use the existing exchange formats; group analysis
and external targets add no saved fields. See
[editing contracts and replacement options](REFERENCE.md#assembly-editing-without-transport-extensions).

## Save the result

```js
const fullData = assembly.toData();
const lightData = assembly.toData(false);
const serialized = JSON.stringify(fullData, null, 2);
```

Your application chooses how to download or persist `serialized`. Full includes
placed geometry; Light reconstructs it from the embedded base definitions and
placement transforms when reloaded. Both preserve supported assembly state.
Reloading restarts random draws from the seed and does not retain the active-type
filter or removed-ID history. Treat this as persistence of supported assembly data;
keep the live model when exact runtime continuation matters.
[Persistence and runtime-state details](REFERENCE.md#persistence-and-runtime-state).

## Importing compact Save/Load data

Compact data is a separate format. It needs external runtime base Parts and rules:

```js
const compactImport = importAggregation({
  format: 'compact',
  data: compactData,
  baseParts,
  rules,
  seed: 42,
});
```

Handle `compactImport.value` and `compactImport.diagnostics` as in the first example.
The importer uses the explicit format and does not try another one after a failure.
Compact data carries less state and cannot preserve Fields or inventory. Prefer
Full/Light core JSON for a self-contained application dataset. Direct `Aggregation.fromData` is an unchecked throwing decoder.
`loadAggregation` is the checked compact workflow and returns the same result shape. [Compact requirements](REFERENCE.md#explicit-serialized-import).

## Dataset producers and additional workflows

Applications that also author reusable definitions can use the shared creation
Operations and `preflightDataset` before export. These apply authoring policies
separately from legacy imports. Core constructors accept prepared inputs.
See [creation workflows](REFERENCE.md#shared-creation-workflows)
and [producer preflight](REFERENCE.md#producer-preflight).

Named metadata/Part queries and scalar Field workflows are available when needed;
their inputs, diagnostics and ownership are described in the
[reference guide](REFERENCE.md). They do not need to wrap every application action.

## Supported scope

The library targets the supported subset of GH-Wasp **0.7.003**:

- Mode 0 placement/growth, directed rules, Parts, connections, colliders and graph state.
- Typed Attributes, SmartAttribute validity and Mode-0 PartCatalog inventory.
- Scalar Fields and named channels for Mode-0 growth without inventory.
- The additional-collider AdvancedPart subset in Mode 1.

Coordinates and tolerances use model units without automatic scaling. Connection
frames are right-handed; `Plane` takes origin, X-axis and Z-axis. Collision checks
test mesh surfaces rather than general solid containment. Mesh imports use Float32
buffers, so geometric roundtrips should use appropriate tolerances.

Boundary remasking, tensors, global/local constraints, graph-grammar aggregation
and recursive Part hierarchies remain outside the supported scope. Explicitly typed
`RhinoCommonObject` Attribute values are omitted under the current native-value
policy; checked import reports this loss. Other supported values and original input
records remain. See the [reference](REFERENCE.md) for exact capability boundaries.

## Reference and development

The [reference guide](REFERENCE.md) owns detailed API, geometry, diagnostics and
format contracts. [Release notes](RELEASE_NOTES.md) describe version changes and
migration. Import public APIs from `webwaspjs`; package subpaths are not exposed.

See [CONTRIBUTING.md](CONTRIBUTING.md) for source development and package checks.
Report reproducible issues in the [issue tracker](https://github.com/winroger/waspjs/issues).

## Related projects

- [Wasp Atlas Explorer](https://github.com/Wasp-Framework/Wasp-Atlas-Explorer)
- [Wasp Atlas Collection](https://github.com/Wasp-Framework/Wasp-Atlas-Collection)

## Credits and license

Roger Winkler — [rogerwinkler.de](https://www.rogerwinkler.de).
Based on [Wasp](https://github.com/ar0551/Wasp) by Andrea Rossi —
[thecomputationalhive.com](https://thecomputationalhive.com/).

MIT. See [LICENSE.txt](LICENSE.txt). Existing source provenance and license notices
are retained; the upstream Wasp project has its own license.
