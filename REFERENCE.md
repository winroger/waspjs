# WaspJS reference

Contracts for `webwaspjs` 0.3.11. Start with the [README](README.md) for installation
and an executable example. Version changes and migration instructions are in
[RELEASE_NOTES.md](RELEASE_NOTES.md).

## Package exports

Import from `webwaspjs` with ESM or `require('webwaspjs')` with CommonJS.
Package subpath imports are not exposed. Source JSDoc supplies editor information;
TypeScript declaration files and a runtime JSON-schema validator are not included.

| Export                                                                                                          | Purpose                                                          |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Aggregation`                                                                                                   | Construct, load, inspect and edit an assembly                    |
| `Field`                                                                                                         | Scalar regular-grid model and transport                          |
| `Part`, `AdvancedPart`, `Connection`, `Plane`, `Collider`, `Rule`                                               | Parts and attachment model                                       |
| `Graph`                                                                                                         | Sequence topology and geometric contact-graph queries            |
| `Attribute`, `SmartAttribute`, `getValidSmartAttributes`                                                        | Typed attributes and validity queries                            |
| `getAttributeValuesByName`, `filterPartsByName`                                                                 | Checked runtime-model semantic queries                           |
| `PartCatalog`, `createPartCatalog`                                                                              | Inventory counts or selection weights                            |
| `generateRules`                                                                                                 | Directed connection-rule generation                              |
| `createPart`, `createConnectionsFromPlanes`                                                                     | Checked basic Part/connection authoring                          |
| `createCollider`, `createAdvancedPart`                                                                          | Checked collision geometry / supported AdvancedPart authoring    |
| `createRule`, `parseRule`                                                                                       | Directed rule authoring with base-reference validation           |
| `createAttribute`, `createSmartAttribute`                                                                       | Checked typed/static attribute authoring                         |
| `createFieldGrid`, `createField`, `orientField`                                                                 | Checked scalar-grid authoring, population and frame orientation  |
| `loadAggregation`                                                                                               | Compact reconstruction with external base Parts and rules        |
| `preflightDataset`, `importAggregation`                                                                         | Runtime producer checks and checked explicit core/compact import |
| `meshToData`, `meshFromData`, `transformToData`, `transformFromData`, `planeToPlane`, `checkMeshesIntersection` | Geometry and transport utilities                                 |
| `Visualizer`                                                                                                    | Browser-only Z-up viewer                                         |
| `types`                                                                                                         | Empty runtime object; JSDoc shapes are comments                  |

Core classes own model behavior. Operations provide host-independent workflows,
including rule generation, compact loading and SmartAttribute queries. Internal
geometry adapters are not part of the package exports.

## Shared creation workflows

These Operations provide the checked authoring boundary for applications and dataset
producers. Explicit reusable validators live in `src/validation/`; core constructors
accept prepared runtime inputs and retain their GH-aligned behavior. The validators
are internal; the composed dataset preflight is described
[separately](#dataset-preflight-and-explicit-import).

```js
const connections = createConnectionsFromPlanes({ planes, types: ['end'] });
if (connections.value !== null) {
  const result = createPart({
    name: 'Block',
    geometry: mesh,
    connections: connections.value,
    collider: colliderMesh,
    attributes: [],
    tolerance: 0.002,
  });
  console.log(result.diagnostics);
  if (result.value !== null) console.log(result.value.toData());
}
```

Both return `{ value, diagnostics }`. Errors yield `value: null`; warnings can
accompany a valid result. Every diagnostic carries `severity` (`error` or `warning`),
`code`, `path` and `message`. Paths are relative to the options object, such as
`planes[1].xaxis` or `connections[0].type`; an empty path refers to the operation as
a whole. Independent input issues are collected; invalid prerequisites prevent
dependent reference checks and construction. Known model/construction guards also yield no result. Unexpected programming errors
and arbitrary host overrides propagate; they are not converted to input diagnostics. Unknown option keys are rejected. Objects with arbitrary overriding getters/methods are outside this
workflow contract.

`createConnectionsFromPlanes({ planes, types = [] })` requires a nonempty array of
WaspJS Plane instances with actual finite Three.js Vector3 components and right-handed
orthonormal axes. Missing/empty types assign `''`; a single type broadcasts; other
counts must match. Types are strings without `_`, `|`, `>` or spaces; empty strings
are allowed. Connections own independent frames, initially owner `''` and ID `-1`.
Unlike GH's partial-list output, any invalid item prevents the entire batch.

`createPart({ name, geometry, collider, connections = [], attributes = [],
tolerance = 0.002 })` requires a nonempty name without the same reserved characters
and an explicit nonempty Collider or mesh. A mesh becomes a simple Collider. No
automatic collider generation, empty-collider fallback, explicit dim or AdvancedPart
options are included in this authoring workflow. Connections must be WaspJS objects
with valid primary/flip frames. Ownership is assigned only to independent copies.

Checks cover plain Three.js Mesh/triangle BufferGeometry (not skinned/instanced),
finite vertices/local affine pose, valid indices, collider flags/associations,
connection types and supported attributes. Scene-parent pose is excluded; coordinates
use model units without automatic scaling. No general solid/engineering validity
or new reflection/contact parity is implied. Buffers are checked in full, independent
of render draw ranges; publicly edited data is checked again on each call.

Validation runs before copying/constructing models. Display/collider buffers,
connection frames and supported JSON attributes are independent in a returned Part;
materials retain Three.js sharing and child/custom mesh data follow existing copy
semantics. Input owners/IDs remain unchanged on workflow success or failure. Typed
attributes use existing supported transform rules; opaque finite JSON is preserved.
Raw typed RhinoCommonObject values are rejected here; values already omitted during
prior Attribute construction cannot be recovered. Legacy imports keep their existing
native-value and metadata policies.

A computed nonfinite center/dimension or construction failure prevents a result.
`complex_collider` warns above 1000 copied triangles. `small_part` warns when the
computed radius is below ten times positive finite tolerance. Tolerance changes
advice only, never collision geometry. Warnings remain in the validation layer.

Direct core calls do not promise these comprehensive checks, contextual diagnostics
or rollback on malformed input. They retain supplied references and can assign
Connection owners before a later failure, matching the existing core order. Use
Operations for checked authoring; this does not tighten legacy constructor/import
name acceptance. Existing algorithm/adapter and transport checks remain where they
were, and this feature does not standardize every model or Operation.

Dataset-wide unique names/rule references, format dispatch, application metadata,
files, UI and undo are outside these two workflows. Host code owns presentation
and persistence; model methods still own runtime editing and queries.

### Additional checked creation workflows

These use the same `{ value, diagnostics }` convention and validate before preparing
independent inputs. Validators remain internal. Existing core/transport behavior is
not replaced by these authoring policies. Actual runtime instances use the same
compatible Three.js/package installation; no application mode is enabled implicitly.

| Operation              | Options and defaults                                                                                                                            | Contract                                                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCollider`       | `{ geometry, multiple=false, checkAll=false, connections=[] }`; null flags use defaults                                                         | Nonempty triangle meshes; nonempty associated connections match mesh count. Copies buffers/frames; triangle count above 1000 warns.                                                                                       |
| `createRule`           | `{ partA, connectionA, partB, connectionB, parts, active=true }`                                                                                | Required base definitions resolve each name exactly once and each nonnegative safe integer connection ID. Existing legacy names can be referenced. Active is stored metadata.                                             |
| `parseRule`            | `{ text, parts, active=true }`                                                                                                                  | Complete `A\|0_B\|1` syntax; validates through createRule. Rejects graph sequences, trailing text/newlines and delimiter-containing names. Derived endpoint diagnostics use `text.partA` etc.                             |
| `createAttribute`      | `{ name, values, transformable=false }`; null flag defaults false                                                                               | Nonempty name/values, supported typed geometry when transformable, finite JSON when static. Attribute names can contain underscores/dots. Raw native values are rejected.                                                 |
| `createSmartAttribute` | Attribute options plus `{ connections=[], connMask=[] }`                                                                                        | Assigned nonnegative runtime Part Connection IDs and exactly one -1/0/1 mask per connection. Empty conditions warn but produce a value; unassigned ID -1 is rejected. Values and stored frames are independent.           |
| `createAdvancedPart`   | Basic Part options plus `{ additionalCollider=null, field=null, supports=[], subParts=[], adjacencyConstraints=[], orientationConstraints=[] }` | Primary collider required; optional additional Collider/mesh is copied. Collections must be empty. Field is null/nonempty channel-name metadata. No constraint/hierarchy implementation or automatic collider generation. |

Declared typed values follow existing transform rules; static opaque finite JSON is
preserved. Inputs are not repaired, downgraded or modified on failed creation.
Collider copies preserve material sharing and model-local pose; no solid-volume or
new reflection/offset parity is claimed. AdvancedPart delegates base preparation to
the checked Part workflow, then constructs the supported subclass using independent
inputs. Independent warnings/errors remain visible in the result.

`generateRules` and positional `createPartCatalog` return `{ value, diagnostics }`,
like all exported Operations. Rule generation returns a Rule array as its value;
catalog creation returns a PartCatalog. Malformed lists, flags and grammar return
null with contextual errors; valid defaults, null flags and broadcasting remain.

PartCatalog constructor uses prepared list inputs. Creation list/count checks live
in its Operation validators; serialized list/name/flag checks are a separate internal
transport utility called by fromData. Existing runtime stock, update-atomicity and
RNG checks remain core behavior because public state and draws can change after
creation. Attribute transport/mask guards and AdvancedPart unsupported-feature gates
are retained to avoid unsupported import or mutated runtime semantics. This is a
reviewed boundary, not a blanket removal of every core guard.

## Semantic queries

These are checked read-only workflows for runtime `Part`/`AdvancedPart` objects.
They return `{ value, diagnostics }`, with null on malformed input and warnings for
valid queries with missing/duplicate matches. Their validators are internal; neither
query introduces a core getter, model wrapper or GH deconstruction/DataTree API.
Raw transport records are not implicitly converted to runtime models.

```js
const lookup = getAttributeValuesByName({ part, name: 'vendor' });
if (lookup.value !== null && lookup.value.found) {
  console.log(lookup.value.values, lookup.value.matchCount);
}
const selection = filterPartsByName({ parts: aggregation.getParts(), names: ['Beam', 'Joint'] });
if (selection.value !== null) {
  for (const row of selection.value) console.log(row.name, row.parts, row.mask);
}
```

`getAttributeValuesByName({ part, name })` selects the **last** exact name match,
matching the GH component's traversal. The result value is `{ found, matchCount,
values }`. Multiple matches produce `duplicate_attribute` but retain the last match;
applications may use matchCount to enforce their own duplicate policy. Missing names
produce `attribute_not_found` with `{ found: false, matchCount: 0, values: [] }`.
A present empty array gives found=true and no missing warning, even when it is the
last of several matches. Earlier duplicate payloads are not interpreted.

Selected values must be an array of finite JSON-compatible data. They are deeply
copied as stored, including unknown JSON fields, without class filtering, geometry
transformation, typed-value conversion or native-value omission. No value is invented
for a malformed selected record. This is a value snapshot, not a runtime geometry
view or a replacement for Part.toData. Native values previously omitted on model
construction/import cannot be recovered. No engineering/geometric validity is inferred.

`filterPartsByName({ parts, names })` returns one `{ name, parts, mask }` row per
requested name, in request order. Source order and repeated source occurrences are
preserved. Duplicate requests produce separate rows/arrays/masks. A mask has one
boolean per source Part. Missing requested names yield empty matches/all-false masks
and `part_name_not_found` at the corresponding names[i], repeated per missing request.

Result rows, match arrays and masks are new containers; **Part objects are live
references**. No geometry copy/serialization, ID change or aggregation edit occurs.
Rows/masks describe selection at query time; rerun the query after editing source
names or collection membership. Base definitions and placed instances can be queried
together; the operation does not own or normalize their identities.

Both use literal case-sensitive string names, including empty/legacy/reserved names.
Inspection does not apply new-authoring name restrictions. Empty parts/names arrays
are valid filter queries; empty requested names return no rows, and empty source
arrays produce empty masks with warnings for requested names. This deliberately
differs from GH's missing-input UI warnings. Invalid/sparse source-Part or requested-name lists give no partial result. Custom throwing getters/overridden runtime methods are outside the
input contract. Caller input is unchanged by ordinary query validation/execution.

`getValidSmartAttributes(aggregation, names, tolerance)` returns the same checked
result shape. Its value is the nested typed-value array; its first-match SmartAttribute
selection and geometric semantics remain distinct from generic attribute lookup.
Malformed names, masks and query prerequisites return diagnostics. Runtime model
objects must be prepared; arbitrary throwing overrides are outside the input contract.

## Result and error policy

All exported Operations and fallible assembly actions return `{ value, diagnostics }`.
Each diagnostic has `severity`, `code`, `path` and `message`. Expected input/domain
failure returns null with error diagnostics. Successful values may carry warnings.
No public unwrap helper or second command facade is required.

Constructors, copy/transform, model configuration, geometry primitives, sampling and
unvalidated `fromData`/`toData` methods are technical APIs for prepared inputs. They
return models/data or void directly and throw for invalid/unsupported prepared state.
Pure getters and predicates likewise return direct values. Known model guards carry
codes. Unexpected programming errors, arbitrary overriding getters/methods and host
callback exceptions propagate, rather than being blanket-caught as input errors.
Checked Operations are the boundary for ordinary application input.

## Aggregation interface

```js
new Aggregation(name, baseParts, rules, (seed = null), (mode = 0), (catalog = null), (fields = []));
const aggregation = Aggregation.fromData(coreData);
```

Aggregation is the single owner of assembly IDs, parenting, graph, occupancy,
inventory and derived Field queues. Runtime names are camelCase; transport records
keep their wire field names. Constructors/direct decoding use prepared inputs;
`importAggregation` is the checked serialized-input boundary.

| Method                                                                                   | Value/contract                                                                                     |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `getParts()`                                                                             | Direct live `aggregatedParts` array                                                                |
| `getBaseParts()`                                                                         | New array of live reusable definitions                                                             |
| `getFields()`                                                                            | New array of live Field models                                                                     |
| `getOpenConnections()`, `getOpenConnectionsForPart(id)`                                  | Direct new arrays; unknown ID gives an empty array                                                 |
| `getValidPlacementsForPart(name)`                                                        | Direct candidate array across the assembly                                                         |
| `getValidPlacementsAtParent(name, id)`, `getValidPlacementsAtConnection(name, id, slot)` | Direct candidates in the requested scope only                                                      |
| `placeFirstPart(name)`                                                                   | Checked result whose value is the registered seed Part                                             |
| `placePartAtConnection(parentId, slot, name, childSlot)`                                 | Checked result whose value is the registered attachment                                            |
| `addFirstPartToAggregation()`, `addPartToAggregation()`                                  | Checked result whose value is one randomly selected registered Part                                |
| `aggregateRandom(count)`                                                                 | Checked GrowthProgress: additional requested/added counts, completed, reason                       |
| `aggregateField(count)`                                                                  | Same GrowthProgress; scalar Mode 0 without inventory                                               |
| `removePartFromAggregation(id)`                                                          | Checked result whose value is the actual removed Part array                                        |
| `modifyParts(target, viewer)`                                                            | Promise of checked AdjustmentProgress: target, count, added/removed Part arrays, completed, reason |
| `setActivePartTypes(names)`                                                              | Direct configuration; null/undefined permits all types                                             |
| `recomputeAggregationQueue()`, `computeNextWithField(part)`                              | Direct prepared-model queue maintenance                                                            |
| `toData(includeGeometry = true)`, `toFileData()`                                         | Direct Full/Light or compact transport; unsupported export throws                                  |

Growth requires a nonnegative safe integer count; invalid counts return null with
`invalid_count`. Normal inability to finish a batch retains its successful prefix
and returns a non-null progress value with `completed: false`. Its `reason` and warning
code identify `no_available_part`, `no_valid_placement`, `id_exhausted` or the Field
`attempt_limit`. Missing/unpopulated Fields and unsupported Field combinations return
error diagnostics. A known model guard before any growth also returns null/error diagnostics; if a batch has already registered Parts, it reports that progress with the guard code as its warning/reason. Zero work is complete where the required model prerequisites hold.

Placement failures use error codes such as `unknown_part`, `unknown_parent`,
`inactive_connection`, `no_matching_rule`, `unavailable_part`, `collision`,
`not_empty` and `id_exhausted`. Expected model guards return their coded diagnostic;
unexpected defects still throw. The seed bypasses subsequent-placement collision checks.

Connection queries return new result/rule arrays with live Plane/Rule references.
`activeConnections` chooses slots; `activeRules` chooses rule indices. A slot without
usable rules can still appear; inspection does not prune or recheck collisions.
Previews preserve scope and parent/slot/rule order. Each owns an independent transformed
Part and matrix and carries parentPartId, connectionId, partName, connectionBId and
ruleIndex. It is not registered and consumes no inventory. Confirm using attachment
identifiers. Active type filtering affects random/Field growth, not explicit previews.

Base definitions, placed Parts and PartCatalog inventory are different roles. Part
IDs support safe numbers and nonempty strings with exact matching. Whole integer-string
IDs in imported state normalize to numbers; names such as `42-beam` stay textual.
Connection indices are numeric. New IDs increase in the live instance; the last safe
integer can be assigned once. Later allocation stops before random draws, stock,
registered state or Field queue edits. Surviving maximum IDs still load/export.
Removal does not rewind the live counter. Import derives the counter from surviving
numeric IDs; deleted-ID history is outside persistence.

Removal follows parent links through dependent descendants, preserves unrelated
branches and the live array, refunds registered stock, removes graph edges and
reopens surviving-parent slots. Its value is a new array of removed Part references;
`removedParts` also records that edit. Unknown IDs return null with `unknown_part`.

Target adjustment chooses the last leaf in current sequence order when shrinking,
so reordered imports cannot accidentally delete ancestors below target. It returns
actual progress; a stopped adjustment has a non-null value and warning/reason.
Viewer callbacks receive successful edits only. A failed model removal leaves its
viewer entity in place. Callbacks are required when edits succeed and do not provide
rollback if the host callback itself throws. Ordinary model actions do not update
viewers automatically; UI, history and undo remain host concerns.

## Dataset preflight and explicit import

These two workflows serve different inputs. Both return `{ value, diagnostics }`;
errors yield null, and warnings may accompany success. They collect independent
issues before dependent construction and leave caller inputs unchanged. Arbitrary
custom getters/method overrides are outside the checked-input contract.

```js
import { preflightDataset, importAggregation } from 'webwaspjs';

// parts/rules are reusable runtime definitions; fields/catalog are optional.
const checked = preflightDataset({ parts, rules, fields, catalog });
if (checked.value !== null) {
  console.log(checked.value); // { partCount, ruleCount, fieldCount }
  // Producer chooses its assembly name, seed, export format and persistence.
}

const loaded = importAggregation({ format: 'core', data: parsedFullOrLight });
if (loaded.value !== null) console.log(loaded.value.getParts());

const compact = importAggregation({
  format: 'compact',
  data: parsedCompact,
  baseParts: parts,
  rules,
  seed: 42,
});
```

### Producer preflight

`preflightDataset({ parts, rules=[], fields=[], catalog=null, mode=0,
tolerance=0.002, maxFieldSamples=1000000 })` accepts a nonempty array of runtime
Part/AdvancedPart definitions, runtime Rules, scalar Fields and an optional
PartCatalog. It does not accept raw JSON records or arbitrary creation-option objects.
On success it returns only independent counts, retaining no runtime references and
constructing no Part/Aggregation or display/collider buffers. Existing Attribute
validators may prepare independent value records and temporary Attribute models.

Checks compose existing Part/frame/mesh/Attribute/AdvancedPart/Rule/Field/catalog
validators. They include new-authoring names, unique base/Field names, sequential
Connection IDs/owners, rule endpoints, supported geometry/collections, finite current
center/dimension and scalar grids. Every non-null Part field name must resolve to a
supplied Field even for a single channel. Named empty grids warn: transport is valid,
but they cannot drive growth. Each Field uses the configurable authoring sample cap;
null/malformed caps fail. Catalog checks use **live remaining stock**, rather than
its potentially stale original amounts list; entries must reference supplied Parts.
An explicitly supplied empty inventory is outside this authoring preflight contract.

Mode is numeric 0 or 1; Fields and inventory each require Mode 0 and cannot be combined.
The additional-collider AdvancedPart subset remains supported without enabling new
constraint behavior. Tolerance is positive finite model-unit advice, not a geometry
repair. Unknown finite Attribute metadata follows the existing creation checks.
Public edits are inspected afresh; no cross-call validation cache is used.

Preflight does not inspect placed graph/parent state, prove collision/solid/engineering
validity, produce transport records, serialize an application envelope or change
owners/IDs. Construct/export an Aggregation using its normal API after inspecting the
result. Passing preflight does not restore a random cursor or guarantee growth completes.

### Explicit serialized import

`importAggregation({ format, data, baseParts?, rules?, seed?, tolerance? })` requires
`format: 'core'` for either Full/Light, or `'compact'` for the separate Save/Load format.
It accepts a parsed finite JSON object, not file text/paths. It never guesses from a
filename, tries another format after failure, or rewrites the input mode/Fields.
Unsupported formats/option keys and compact-only options on core imports fail.

Core structural checks accept legacy array/dictionary base/rule collections, supported
Part discriminators, inline triangle/quad meshes, valid frames, directed references,
unique base/Field names and current capability combinations. Mesh coordinates must
fit finite Float32 buffers. Empty simple colliders and legacy names containing reserved
characters are retained; authoring-only explicit-collider/name/sample-cap policies do
not apply. The current core dictionary cannot own a base Part named `__proto__`; the
checked importer rejects that case rather than losing it. This does not restrict a
placed string ID with that spelling.

Numeric connection references must be nonnegative safe integers. Where core readers
accept integer strings, the checked importer also accepts complete decimal integer
tokens with an optional sign and leading zeros (for example `"+00"` or `"01"`).
Whitespace, suffixes, fractional/exponent strings, empty strings, booleans and unsafe
integers are rejected before reader conversion. A JSON number such as `1e0` is already
the integer `1`; its original spelling is not available after parsing. Collider
`valid_connections` entries index collider geometry, not Part connections, and must
be in range. Serialized Connection IDs additionally allow the unassigned `-1`
sentinel. Core Part active/parent-connection indices use the same integer-token
checks; compact active slots retain their existing numeric-only contract. Part IDs
and parent/child Part references remain distinct from connection indices; textual
identifiers such as `42-beam` are not truncated.

Record-local checks run before reconstruction; they are not a complete schema engine.
The workflow delegates to Aggregation.fromData. Existing reader normalization/recovery
remains: integer ID conversion, canonical planes, omitted Light geometry recovery,
sequence handling and missing graph reconstruction. Reconstructed graph/parent/slot
integrity is checked by the core transport helper. Dependent reconstruction failures
return `import_failed` at `data` with the reader's message; independent structural
issues carry record-relative paths such as `data.parts[1].connections[0].plane`.

Compact imports require explicit runtime `baseParts` and `rules` arrays; base names
must be unique and references resolve. Optional finite numeric seed defaults to null;
null/omitted positive connection-match tolerance defaults to 0.002 model units.
`loadAggregation` returns a checked result and performs numeric-ID ordering, positive-rigid reconstruction and
unique parent-connection recovery. Unsupported constrained/AdvancedPart placed
records, missing bases or ambiguous matches fail. External source definitions and
input records are unchanged even if later reconstruction fails. Legacy compact ID
rules remain unchanged; no renumbering or whole-graph ID setter is introduced.

The returned value is an ordinary Aggregation with existing ownership, editing and
export behavior. Supported envelope/Field/AdvancedPart/Attribute/catalog and graph
metadata follow their current readers. **This is not a blanket lossless import**:
`native_value_omitted` discloses the existing typed RhinoCommonObject policy, and
`unretained_metadata` identifies unknown keys at plain Part/Connection/Rule/mesh/frame/
Collider or compact locations that the existing reader does not retain. Opaque JSON
inside supported attributes is not mistaken for typed native geometry. Original
records remain unchanged; consumers can decline a result with these warnings.

Atlas mode/Field sanitizer policy, Pipe catalog/profile/unit/port mappings, downloads,
files, repair, UI and application dependency adoption remain outside these workflows.
Internal validators/adapters remain private; only the two composed workflows are new
package-root exports. No automatic application migration is performed.

## Reading and exporting data

For contextual diagnostics and explicit format selection, use the checked
[import workflow](#dataset-preflight-and-explicit-import).
Direct model readers use the prepared-input/throwing category; Operations use checked results.

Full `aggregation.toData()` includes placed display geometry and colliders in
assembly coordinates. Placement is baked into exported vertices without mutating
runtime or base meshes. Importing inline placed geometry does not apply the Part
transform again. Scene-parent transforms are outside the export contract.

Mesh imports use Float32 vertex buffers. Reloading transformed Full geometry can
round its coordinates to that precision; plane axes are also normalized on import.
Use model-appropriate tolerances for geometric roundtrip comparisons rather than
requiring byte-identical coordinates.

Light `aggregation.toData(false)` includes reusable definitions, transforms,
connections, graph, attributes and supported inventory. It omits per-instance
display geometry and primary colliders; import reconstructs them from the base
Part and placement transform. Additional colliders and instance attributes are
included in their placed coordinates in both variants.

Reusable definitions may already have positive-rigid transform history. Their
geometry is in the base's current pose, while instance `transform` records remain
cumulative. Recovery applies `instanceTransform × inverse(baseTransform)` to the
base geometry, primary collider and any omitted inherited attributes/additional
collider. Inline placed values are used directly. The base reference transform
must have a finite inverse when recovery needs it; invalid references fail rather
than silently producing zero or nonfinite geometry. This does not extend affine,
reflection or shear compatibility.

The compact format is distinct. `loadAggregation(compactData, baseParts, rules,
seed = null, tolerance = 0.002)` reconstructs it using external bases/rules.
It supports unconstrained Parts with positive rigid transforms and unique matching
connection frames. Missing or ambiguous connections give null with diagnostics in the checked compact workflow. Numeric IDs are sorted;
string IDs sort afterwards. It reconstructs the sequence graph but does not carry
instance attributes, inventory or a random cursor. Compact AdvancedPart loading
and exporting compact state with inventory are rejected.
The same relative-base recovery rule applies to compact reconstruction, retaining
the saved cumulative instance transform. Optional null/omitted `children` means
an empty list; a supplied list must contain safe integer or nonempty textual Part
IDs. Malformed collections/references return contextual input diagnostics before
construction; relationship consistency remains a reconstruction check.

Full/Light loading validates supported structure, graph and parenting references,
IDs, sequence and occupied slots. A missing or empty graph is reconstructed from
parenting. Invalid references, duplicate IDs and parent cycles throw. Additional
JSON metadata is copied through supported roundtrips. Loading does not perform a
complete geometric or engineering validation of an existing assembly.

## Parts and geometry ownership

```js
new Part(
  name,
  mesh,
  connections,
  (collider = null),
  attributes,
  (dim = null),
  (id = null),
  (field = null)
);
```

Construction retains the supplied mesh/collider and Connection objects. It assigns
the Part name to each Connection's `part` field and sequential IDs from zero.
Use separate Connection copies for independent Part definitions. `Part.fromData()`
constructs Connections without changing its input JSON.

`Part.copy()`, `Part.transform()`, Light `Part.fromData(data, basePart)` and Collider
copy/transform allocate independent geometry buffers. Editing vertices, indices
or normals on a result does not modify its source. Materials retain Three.js
sharing semantics. Viewer clones, custom geometry metadata and caller-owned
resource disposal have separate ownership requirements.

`Part.transform(matrix, transformSubParts = false, maintainParenting = false)`
returns a transformed copy. For successive placements, the recorded matrix is
`newTransform × previousTransform`. Supported parity concerns positive rigid
transforms; general reflection, shear and hierarchy transformation are not covered.
`Part.toData(includeGeometry = true, includeCollider = true)` has independent
geometry/collider flags; the second flag does not suppress attributes.

`Part.center` is the area-weighted display-mesh surface centroid, not a physical
mass or volume centroid. Indexed/non-indexed triangles include local mesh pose;
scene parents are excluded. Nonuniform scale changes surface-area weights. Quads
use the mesh importer's triangle split. Empty/zero-area triangles yield the origin.

## Part dimension

Omitted or `null` `dim` is the largest distance from the display surface centroid
to all primary collider vertices, including unused vertices and alternative meshes.
Additional colliders do not contribute. Nonfinite primary vertices are rejected
when computing an automatic radius. Explicit dimensions, including zero, and
imported dimensions are preserved.

Missing/empty primary colliders use the display bounding-sphere fallback with
maximum local scale. GH Wasp yields `None` without primary vertices; this finite
fallback is a JavaScript boundary. Dimensions are used by geometric Graph neighbor
filtering and do not replace collision validation.

## Connection frames and model units

Planes are right-handed and orthonormal: `X × Y = Z`.
`new Plane(origin, xaxis, zaxis)` derives Y from `Z × X`. Local Z is the attachment
normal and can point in any direction. `Connection.flip_pln` preserves X and
reverses Y/Z. Viewer camera up is independent of connection coordinates.

`Plane.fromData()` reads origin/X/Y with X/Y authoritative, or origin/X/Z.
A redundant Z parallel or opposite to `X × Y` is accepted and normalized; an
unrelated Z, nonfinite coordinates or zero/collinear axes throw. `Plane.toData()`
emits origin and canonical X/Y/Z. Inputs are not rewritten.

Coordinates and tolerances use model units; no automatic unit or Y-/Z-up conversion
occurs. Graph and occlusion defaults are `0.002`; choose tolerances appropriate to
the dataset. Transform utilities convert matrix storage conventions rather than
coordinate-system handedness.

## Rules and manual placement

```js
generateRules(
  parts,
  (selfPart = true),
  (selfConnection = true),
  (useTypes = false),
  (grammar = [])
);
new Rule(partA, connectionA, partB, connectionB, (active = true));
```

Explicit null generator flags use the stated defaults. Disabling `selfPart`
excludes equal base-Part names. Disabling `selfConnection` excludes equal connection
IDs, including across different Part names. Type matching compares type values;
grammar entries such as `socket>plug` are directed type pairs. Valid grammar input
order and duplicates are retained. Type grammar is separate from Graph-Grammar
aggregation.

`Rule.fromData()` preserves both directed endpoints and normalizes valid integer
connection IDs to numbers. Null/omitted serialized `active` defaults to `true`,
matching checked import; explicit `false` is preserved. Checked import rejects other
nonboolean flags; the direct reader retains its prepared/legacy input contract.
`Rule.active` is metadata: setting it false does not
remove an entry from selection. Control usable indices through
`Connection.activeRules`. Manual placement, candidate queries and random growth
use that state. Editing a connection-query result's rules array does not change
the underlying table.

## Attributes

`Part.attributes` is an optional copied JSON array. Construction also accepts
Attribute/SmartAttribute instances, immediately converted to transport records.
Opaque metadata without a `class_type` is retained without inferring geometry.

```js
new Attribute(name, typedValues, transformable);
new SmartAttribute(name, typedValues, transformable, connections, connectionMask);
```

`Attribute.fromData()`, `toData()`, `copy()` and `transform()` preserve typed records
and extra JSON fields. Nested/static values are independently copied.
`Attribute.fromData()` dispatches the SmartAttribute discriminator.

Declared transformable geometry follows positive rigid placement:

| Type    | Payload                              |
| ------- | ------------------------------------ |
| `Point` | `[x, y, z]`                          |
| `Line`  | `{ from: [x, y, z], to: [x, y, z] }` |
| `Plane` | Origin/X/Y, optional redundant Z     |
| `Mesh`  | Vertex/face JSON                     |

Except for the temporary native-object omission below, unsupported declared
transformable types, invalid values or unsupported matrices throw. Static dictionaries, colors, vectors, boxes and opaque geometry JSON are
copied without interpreting nested coordinates. Full/Light instance attributes
are already placed; import does not transform them twice. An omitted instance
attribute field inherits transformed base values; an explicit empty array stays empty.
InternalTransform and general RhinoCommon runtime objects are unsupported.

Null/missing or malformed typed payloads fail with known model guards during
technical transformation and diagnostics during checked authoring. Core import
retains its existing structural/metadata policy; it does not eagerly validate every
declared Attribute's transformability. Static/opaque payloads are not inferred or
rejected merely for resembling geometry.

**Temporary native-object policy:** values explicitly typed
`RhinoCommonObject` are omitted on Attribute/SmartAttribute construction/import,
Part copying and runtime export, even when static. Other values in a mixed list,
attribute envelopes and SmartAttribute masks remain. An attribute containing only
native values keeps its name and an empty values array. Opaque unrelated JSON is
not inspected recursively. No equivalence to display meshes is inferred; no
native geometry is decoded or left at stale coordinates. This is an explicit
lossy policy for the current source, while original input files stay unchanged.

SmartAttribute transforms move transformable values; its stored Connection frames
stay at their definition coordinates. Connection IDs refer to indices on the
placed Part. `getValidSmartAttributes(aggregation, names, tolerance = 0.002)` returns
a checked result with independent typed value groups as its value, nested by placed Part, then requested attribute name.
The first matching SmartAttribute wins even when invalid. Missing/invalid matches
add no group; duplicate requested names repeat groups.

A mask value `1` requires a free slot, `-1` a blocked slot and `0` ignores it.
Empty/shorter masks are allowed; unknown mask values or masks longer than the
attribute Connection list produce diagnostics in the checked query. Direct SmartAttribute model validity methods throw for those invalid masks.

`aggregation.checkBlockedConnections(part, false, null, tolerance = 0.002)` returns
**free connection indices**. It checks strict distance `< tolerance` from each
connection origin to other display-mesh surfaces and skips equal-ID Parts.
It does not use active slots, colliders or the graph; an interior point away from
surfaces can be free. Empty queried meshes throw. Visibility and scene-parent
transforms are excluded.

With `connectionsOnly=true`, every slot is checked against every connection origin
on the other Parts, regardless of type, orientation, rules, active slots, meshes,
colliders or the sequence graph. Every coincident slot is excluded, including
several different contacts between the same two Parts. Both geometric modes skip
same-ID Parts and compare strict distance `< tolerance` in model units. The default
0.002 reproduces the pinned GH reference-run tolerance; GH itself derives its global
tolerance from the Rhino document. No automatic unit scaling is performed.

A non-null `customGraph` must be a runtime Graph and takes precedence over either
geometric mode. Outgoing `conn_start` indices for the queried Part are excluded;
incoming edges do not close slots implicitly. Missing nodes leave all slots free.
The existing graph stores one connection pair per directed Part pair, so use the
connection-origin mode to query all contacts between the same two Parts.

Queries return independent index arrays and do not change `activeConnections`,
rule tables or either graph. Applications can derive occupancy and apply stricter
mating policies separately. Repeated coincident neighbours close each index once;
the Python list-removal exception on repeated hits is not reproduced.

## Scalar Fields

### Checked Field workflows

```js
const gridResult = createFieldGrid({ boundaries: meshes, resolution: 1, plane });
if (gridResult.value !== null) {
  const grid = gridResult.value;
  const result = createField({
    grid,
    name: 'gradient',
    values: grid.pts.map((p) => p.x),
  });
  console.log(result.diagnostics); // Includes a warning that boundaries are not remasked.
  if (result.value !== null) {
    const moved = orientField({ field: result.value, targetPlane });
    console.log(moved.value?.toData());
  }
}
```

All three return `{ value, diagnostics }`, with null on errors and optional warnings
on success, using the shared [checked-result convention](#shared-creation-workflows).
They accept runtime models/Three.js instances from the same compatible installation,
reject unknown options, validate before copying, and preserve source inputs on failure.
Reusable workflow checks live in `src/validation/fields.js`; they are internal.

| Operation         | Options/defaults                                                          | Behavior                                                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createFieldGrid` | `{ boundaries, resolution?, plane?, maxSamples=1000000 }`                 | Nonempty triangle meshes define combined bounds in the supplied right-handed Plane (null/omitted: WorldXY). Local mesh placement is included; scene parents are excluded. Returns an independent unpopulated Field named null; inspect its `pts` directly. |
| `createField`     | `{ grid, values, name='field', useBoundaries=false, maxSamples=1000000 }` | Copy a runtime scalar grid and replace its samples. Null/omitted name uses `field`; authored names are nonempty without `_`, `\|`, `>` or spaces. Exactly one finite scalar per point is required. Previously populated templates are allowed.             |
| `orientField`     | `{ field, targetPlane, maxSamples=1000000 }`                              | Map the source grid frame to a required canonical right-handed target Plane, including rotation/translation. Returns independent geometry/metadata with identical sample order, values and spacing. Empty grids are allowed.                               |

Grid points are X-fastest, then Y, then Z. The grid frame origin moves to the minimum
corner of the oriented bounds. Counts are `ceil(span / resolution) + 1`; near-integral
ratios within 128 machine epsilons are snapped before rounding, avoiding spurious
extra nodes from rotated-frame roundoff. Nonintegral spans extend to the next node.
Null/omitted resolution uses GH's oriented X extent / 10 and emits
`default_resolution`. A zero X extent needs explicit positive resolution. Explicit
spacing supports planar, linear and point bounds, with count one on collapsed axes.
Open/degenerate meshes may define bounds; no watertightness or containment is inferred.

Positive safe counts/product and `maxSamples` are checked before point allocation or
runtime copying. The default cap is **1,000,000 samples**; supply a positive safe
integer no greater than 2³²−1 to change it. This is a sample-allocation policy, not an
exact byte limit or a boundary-buffer size limit. Imports do not inherit this creator
cap. Mutable template points/frame/XYZ sample nesting, finite scalar values, geometry,
unknown finite JSON metadata and scalar-only support are rechecked on workflow calls.

Boundary meshes and supplied samples are retained unchanged by population.
`boundaries_not_remasked` warns when meshes are present; `useBoundaries: true` returns
`unsupported_remasking`. Unlike GH's Field component, these workflows do not calculate
inside/outside masks. Supply baked masks explicitly; zero scores remain valid samples,
not hard constraints. Orientation moves boundary meshes without remasking and does
not use GH's diagonal-sign heuristic for normal flips. Tensor values, modes/catalog
combinations and constraints gain no additional support.

Use Aggregation's existing constructor/methods for growth and editing; these workflows
introduce no global reset state, second assembly owner or aliases for its methods.

### Runtime model and growth

```js
const field = Field.fromData(fieldData);
const assembly = new Aggregation('Field growth', parts, rules, 42, 0, null, [field]);
assembly.aggregateField(10); // Try to add ten Parts, including a seed when empty.
```

`new Field(name, points, count, resolution, plane, values = [], boundaries = [])`
accepts Vector3 sample points, positive integer XYZ counts, positive spacing and a
Plane as prepared inputs. The default plane is WorldXY. Sample positions must match the regular grid:
X varies fastest, then Y, then Z. The plane origin is the first sample. Constructor
inputs and `fromData` records are copied independently, including boundary meshes.
Unknown Field envelope metadata is preserved. `toData`, `copy` and positive-rigid
`transform` return independent data/models. Values and resolution stay unchanged
on rigid transformation; boundary meshes move without remasking.
Runtime copies preserve independent geometry buffers and Three.js material sharing
without a transport roundtrip. Direct constructors do not perform comprehensive
authoring/grid checks; use the checked workflows for creation and `fromData` for
serialized records. The reader checks finite regular-grid data separately, without
applying authoring name restrictions or sample caps. Runtime scalar-replacement,
sampling bounds/empty-grid and positive-rigid transform guards remain model behavior.

`returnCountVec`, `returnPtsList` and `returnValuesList` return independent arrays.
`setValues(values)` atomically replaces one finite scalar per point and increments
the revision used to invalidate aggregation queues. Tensor records, nonfinite
values and `setValues(values, true)` remasking are rejected. An empty values list
can be transported, but cannot be sampled or used for growth.

`contains(point)` tests the oriented sample box, including its boundary.
`returnPtVal(point)` floors grid-plane coordinates; it is not interpolation or
nearest-neighbor rounding. Out-of-box/nonfinite queries throw. Floating roundoff
within 128 machine epsilons of a sample index is snapped to that index.
`returnHighestPt()` returns a grid-oriented Plane at the first maximum in flattened
order, including negative/all-zero data. This fixes GH's -1 sentinel fallback;
no constraints are applied by this first-pack maximum query.

An Aggregation owns copies of the supplied Fields. Names must be unique nonempty
strings. With multiple Fields, each Part's `field` selects a channel; null selects
the first Field as in the GH component, without mutating the base metadata.
Configuration order is preserved even for numeric-looking names such as `'10'`
and `'2'`; it determines the default channel and serialized Field array order.
Missing named channels throw. `getFields()` returns live models inside a new array.
Use `setValues` for sample edits and explicitly rebuild after direct rules/Part
edits; direct mutation of sample arrays/frame is outside the tracked-edit contract.

Field growth is **Mode 0 without inventory only**. The first Part's surface
centroid is placed at its channel maximum and oriented to the grid plane. Later
candidates are scored at transformed centroids, highest first; reverse connection/
rule traversal and bisect-left insertion retain older queued candidates first on
equal scores. Candidate geometry is validated by ordinary explicit placement,
including current occupancy. Parent references use exact IDs rather than indices.
Random and manual placement remain independent of Field-box clipping.

Full/Light loads reconstruct the queue when needed. Normal random/manual changes,
removal, active-type-filter changes and `setValues` invalidate it. Field growth
honors `setActivePartTypes`; explicit placement remains unrestricted by that filter.
The queue is derived, not serialized, and loading does not restore an RNG cursor.
`aggregateField` returns checked GrowthProgress with actual requested/added counts,
completion and an optional stop reason. Successful earlier additions remain. It uses the GH-style count×100 attempt budget, so a nonempty queue
does not imply that a requested batch will finish. Compact export with Fields
throws rather than dropping them.

Boundary meshes and baked zero values are preserved. Zero scores are allowed;
a Field mask is not a hard Mesh constraint. Boundary remasking, global
constraints, Field growth in other modes and Field+catalog combinations remain
unsupported. Imported additional opaque native attributes follow the temporary
omission policy above. Native comparison covers the small scalar/rotated-grid
and unique-gradient cases, not all GH components or general Rhino geometry.

## Part catalogs

```js
new PartCatalog(names, amounts, (isLimited = true), (isAdaptive = false));
createPartCatalog(parts, amounts, (limited = false), (adaptive = false));
new Aggregation(name, baseParts, rules, seed, 0, catalog);
```

PartCatalog stores remaining counts or selection weights, separately from reusable
base definitions. Names are unique nonempty strings. Limited counts are nonnegative
safe integers; unlimited weights are finite and nonnegative. The factory returns a checked result and uses
component defaults, accepts null flags, broadcasts one amount and rejects empty
Part input. An empty direct catalog is valid.

`dict` contains current quantities; `amounts` is a construction snapshot. Other
fields include `parts`, `partsTotal`, `isEmpty`, `isLimited` and `isAdaptive`.
`update(name, difference)` subtracts limited counts; fixed unlimited weights stay
constant. Adaptive unlimited updates apply the difference and rescale by
previous-total/new-total using floating arithmetic. Limited takes precedence.
Negative/unsafe results and zero denominators fail before mutation.

`returnRandomPart(randomFn = Math.random, allowedParts)` chooses uniformly among
positive entries; `returnWeightedPart` chooses proportionally. Draws are in `[0,1)`.
Neither consumes stock; exhaustion returns null without drawing. Sampling follows
`parts` order. `copy()` independently snapshots current stock and extra JSON.

An attached catalog governs Mode-0 random/manual placement and previews; Mode-1
inventory is rejected. Successful placements consume stock; previews do not.
Removal refunds registered types. Random filters intersect available inventory.
A base type absent from inventory is unavailable for new placement.

Full/Light exports use current quantities; loading preserves fractions/metadata
and does not debit imported instances again. Registered imported instances are
refundable, so callers must supply consistent remaining stock. Compact exports
with inventory throw.

## Collider checks

Direct checks, candidate queries and placements share a mesh-surface predicate.
All collider meshes contribute. `multiple=false` treats them as a composite;
`multiple=true` treats them as alternatives, where one free variant suffices.
`checkAll` controls enumeration of free variants. Associated-connection validity
uses free geometry indices; `checkCollisionsById()` does not change that list.
Its IDs are indices in the supplied Part array, not Part IDs.

`checkMeshesIntersection()` uses local model pose and private Float32/BVH data.
It excludes scene parents, render groups and draw ranges. It preserves source
buffers, indices, matrices and caller BVHs. Pose/replacement/versioned buffer edits
invalidate caches; direct position/index edits must set `needsUpdate=true`.
Private caches consume CPU memory. Face counts use BufferGeometry triangles.

Positive BVH triangle results are checked against face-normal and edge-cross-edge
separating axes using projections relative to one triangle vertex. This rejects
disjoint triangles when a nearly zero-length plane-clipping segment makes the
dependency report an intersection. The numerical allowance covers double
arithmetic roundoff; it is not a model-space clearance or collider shrink.

Collision means surface intersection, not occupied-volume containment. Coplanar
and degenerate triangle pairs and strict axis-aligned bounding contacts have
limited behavior; some rotated touching cases intersect. There is no universal
contact-is-allowed guarantee or general Rhino geometry parity.

An empty simple primary collider falls back to the unscaled display mesh; empty
alternative colliders are blocked. Primary placement checks do not use a separate
center-overlap gate or dimension-radius prefilter. `coll_check=false` bypasses
primary checks, not Mode-1 additional-collider checks.

`collider.checkIntersectionWithLine(line)` accepts a finite `THREE.Line3` or an
object with finite `start`/`end` XYZ points. It checks both triangle sides on every
collider mesh, independent of alternative flags. Empty colliders return false;
invalid endpoints throw when a mesh is queried. Covered edge/endpoint contacts
count; zero-length, coplanar and degenerate cases return false. Float32 precision
limits apply. `checkGlobalConstraints` is an unimplemented placeholder.

## AdvancedPart and supported modes

```js
new AdvancedPart(
  name,
  mesh,
  connections,
  primaryCollider,
  attributes,
  additionalCollider,
  [],
  dim,
  id,
  field
);
new Aggregation(name, baseParts, rules, seed, 1);
```

AdvancedPart requires a primary Collider. Supports, subparts, adjacency and
orientation collections must be empty; recursive hierarchy is unsupported.
Mode 0 carries additional collider data without checking it. Mode 1 checks it
after primary checks, including with `coll_check=false`. The first seed bypasses
these placement checks. Modes 2/3, Fields and global constraints are unsupported.

Additional collider meshes/frames transform with the Part and have independent
copy buffers. Valid alternative indices do not remove/reopen Part connections.
Query/manual/random checks operate on independent candidates rather than base Parts.
Full/Light imports preserve placed additional collider data; an omitted field can
inherit its transformed base value, while explicit null clears it.

`AdvancedPart.transform(matrix, transformSubParts = false, subLevel = 0,
maintainParenting = false)` has a different third argument from Part.
Nonzero sublevels and recursive transforms throw. Its export flags have the same
geometry/primary-collider meanings as Part. Automatic dimensions use primary vertices.

## Graphs and random continuation

`aggregation.graph` is a directed sequence Graph carrying `start`, `end`,
`conn_start` and `conn_end`. Placement/removal and Full/Light state keep this graph.
`Graph.fromAggregation(aggregation, fullGraph = true, tolerance = 0.002,
filterByRules = false, customRules = [])` creates a separate geometric contact graph.
It uses Part center/dimension neighbor filtering, compares connection origins
without normals, and retains the first connection pair per directed Part pair.
Rule filtering is directed; empty custom rules use aggregation rules.
`fullGraph=false` returns the existing live sequence graph.

Graph supports `fromData`, `toData`, `addNode`, `addEdge`, `removeNode`, `countEdges`,
`getNodes`, `getEdges` and `getEdgesAttributes`. The last two accept `flatten=false`.
Transport and edge-attribute results copy JSON. Duplicate directed pairs keep the
existing edge. Attribute-driven graph export throws.

Random growth uses Mulberry32 with an unsigned 32-bit seed. The seed is serialized;
the RNG cursor and random Part-type filter are not. Loading restarts the seed,
not the previous draw position. Equal Python/JavaScript seeds do not imply equal
assemblies. Explicit placement using named attachment identifiers is available
without relying on the random draw sequence.

### Persistence and runtime state

Full/Light transport is a saved assembly representation, not an exact in-memory
checkpoint. It preserves supported placed IDs/parenting/graph, geometry, attributes,
remaining catalog quantities, scalar Fields, mode and collision settings. Reloading
reconstructs models rather than cloning every mutable runtime detail:

| State                   | Reload behavior                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| RNG seed / cursor       | Seed is retained; draws restart from that seed                                                                                  |
| Active Part-type filter | Not stored; reapply `setActivePartTypes` after loading if required                                                              |
| Removed Parts / next ID | Removal history is omitted; next ID is computed from surviving numeric IDs, so previously removed IDs may be reused             |
| Connection rule tables  | Derived again from rules; custom runtime edits to active-rule tables are not checkpointed                                       |
| Field candidate queue   | Derived again when needed; original queue history is not stored                                                                 |
| Geometry and resources  | Mesh buffers are reconstructed with Float32 precision; materials, viewer resources and custom runtime objects are not persisted |

Keep the live Aggregation for continued computation when its current random sequence,
filters and ID history matter. For a detached saved record, serialize with
`JSON.stringify(assembly.toData())`; raw `toData()` results can still expose the
Collider `valid_connections` array reference described in its contract. Loading a
saved record does not promise identical subsequent random growth. Applications own
undo/history and any state they choose to reapply; WaspJS supplies no exact runtime
snapshot/restore API. Candidate queries already provide independent preview Parts
without registering them or consuming inventory.

## Visualizer and host integration

`new Visualizer(container, sizingContainer = container)` accepts selectors or DOM
elements, requires a browser/WebGL and starts rendering/resize handling immediately.
Give its container an explicit size. It uses Z-up and is a basic display helper,
not an editor or picking framework.

`addEntity(part)` makes a scene clone sharing geometry/materials;
`removeEntity(part)` removes the named clone. Call `dispose()` on teardown to stop
the loop and release listeners, controls and renderer. Caller-owned materials and
geometry remain the caller's disposal responsibility.

Importing WaspJS installs `three-mesh-bvh`'s raycast adapter on
`THREE.Mesh.prototype.raycast`. Applications with their own adapter must account
for that shared Three.js prototype. Collision acceleration uses separate private
geometry caches.

## Assembly editing without transport extensions

These JS-specific methods edit the existing Part/Connection/sequence-forest model.
Existing constructors and Full/Light/compact readers/writers are unchanged. Edits
change ordinary values such as transforms, parents, indices and slots; they add no
group, anchor, fragment or transaction fields.

Mutations, fragment extraction and replacement preparation return `{value,
diagnostics}`. Expected input/domain failures return null with diagnostics;
unexpected implementation/host exceptions propagate. Component, attachment,
orientation and collision getters return direct values for prepared models and can
throw model guards for invalid state.

| Method                                                                        | Value / behavior                                                                                                                                                |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getComponentIds(id)`                                                         | Whole-component IDs in sequence order; unknown ID gives `[]`                                                                                                    |
| `getBranchIds(id)`                                                            | Descendant IDs including the root; unknown ID gives `[]`                                                                                                        |
| `placeDetachedPart(name, transform = null)`                                   | Registered independent root. Matrix4 is its cumulative positive-rigid pose; null retains the authored base pose. Works in a nonempty assembly                   |
| `disconnectPart(id)`                                                          | Detached child root; retains both resulting components at their world poses                                                                                     |
| `removePartOnly(id)`                                                          | Removed Part; children remain as roots. Existing `removePartFromAggregation` still removes a subtree                                                            |
| `transformComponents(ids, delta)`                                             | Moved Parts in the union of selected whole components, transformed once by `delta × previous`                                                                   |
| `getComponentAttachments(id)`                                                 | Frame/rule-only `{sourcePartId, sourceConnectionId, parentPartId, parentConnectionId, transform}` choices; transform is a world delta and geometry is unchecked |
| `attachComponent(sourceId, sourceConnectionId, parentId, parentConnectionId)` | Moved Parts; reroots if necessary, validates reversed directed rules, joins different components and checks geometry                                            |
| `extractFragment(ids)`                                                        | Owned runtime `{parts}` containing exactly the selection, with boundary joints released                                                                         |
| `insertFragment(fragment, delta = identity)`                                  | `{parts, idMap}` with fresh IDs; requires a fragment from this installation and matching existing definitions                                                   |
| `getJointOrientations(id, options = {})`                                      | Frame/rule-only `{partId, parentPartId, parentConnectionId, childConnectionId, current, transform}` choices, with world-delta transforms                        |
| `orientJoint(id, parentConnectionId, childConnectionId)`                      | Reoriented branch root; changes the authored frame pair and moves descendants rigidly                                                                           |
| `getReplacementPlan(replacements, options = {})`                              | Independent poses/frames with `geometryChecked:false`; no meshes are copied and collisions are unchecked                                                        |
| `replaceParts(replacements, options = {})`                                    | `{parts, replacedIds, movedIds}` after atomic simultaneous replacement/reflow and geometry checks                                                               |
| `getCollisionReport()`                                                        | Read-only pairwise `{firstId, secondId, firstBlocked, secondBlocked}` blockage reports                                                                          |

Successful edits replace affected Part instances and the sequence Graph: reacquire
them by stable ID. Unrelated Parts retain identity; the placed array remains live.
Edits stage stock, IDs, geometry and topology before commit, then invalidate the
Field queue. Failures never debit stock, allocate IDs, advance random draws or
change queues. Movement/reorientation/attachment allocate no IDs or stock. Existing
mode, inventory, Field and AdvancedPart limits remain. Extra contact edges and
cycles are rejected rather than silently discarded.

Rigid edits retain instance slots and selected rule indices. Detached placement
and fragment insertion derive tables from current rules. Fragments are owned
runtime editing values, not JSON/checkpoint formats. Capturing two Parts copies
two; moving those same IDs moves the whole component. Captures remain independent
of later source changes and repeated inserts. No definition merge or catalog swap
is performed.

Orientation considers only `options.parentConnectionIds` and
`options.childConnectionIds`, defaulting to the existing joint's single ID. Supply
explicit authored alternatives to offer other choices. A chosen endpoint must be
free or belong to the current joint. Rules, slots and geometry are rechecked at
commit. No continuous rotation, exclusive opening-group model, same-component
cycle closure or multiple joints per Part pair is introduced.

### Simultaneous replacement

`replacements` is a nonempty `Map<placedId, existingDefinitionName>`. Preview and
commit share one authoritative frame evaluator. The final set is checked together:
an A/A → B/B transition can succeed when either A/B intermediate is invalid.
Definitions/rules are not exchanged. Part/AdvancedPart class changes are rejected;
unchanged neighbors can move as their component reflows.

- `connectionMappings`: Map from changed placed ID to a complete injective Map of
  old to new connection IDs. Otherwise authored axes/types must give a unique
  correspondence; repeated/symmetric frames require explicit intent.
- `rootAnchors`: Map from changed root ID to an old connection ID whose world frame
  must remain fixed. Changed roots require an anchor; there is no implicit first
  connection choice. Unchanged roots keep their poses.
- `allowTypeChange = false`: allow correspondence across different connector types.
  Every final directed joint still requires a usable rule.
- `attributes = 'instance'`: retain instance values, transform supported typed
  geometry and remap SmartAttribute connection IDs/owners. Choose `'definition'`
  explicitly to use replacement-definition attributes instead; conflicts are not
  merged automatically.
- `fixedContacts = []`: `{partId, connectionId}` references whose existing type,
  position, normal and tangent must survive this edit. These are per-call checks,
  not saved anchors or global constraints.
- `positionTolerance = 1e-6` model units and `angularTolerance = 1e-6` radians govern
  fixed-frame checks; angular tolerance also controls inferred correspondence.

Preview validates topology, correspondence and staged stock, returning
`{geometryChecked:false, replacedIds, placements}`. Each placement has `partId`,
`partName`, `parentId`, parent/child connection IDs, cumulative `transform` and
independent `{connectionId,type,plane}` records. It does not establish collision
safety. Commit recalculates against live state and performs required geometry
checks. `movedIds` covers the evaluated affected components, including unchanged
definitions. Refunds/debits are staged together; failure commits no partial change.

### Advisory frame and external-target Operations

`analyzeConnectionAlternatives({part, units, positionTolerance, angularTolerance})`
returns `{units,groups}` with authored `connectionIds`, type and independent
origin/normal vectors. Tolerances are explicit; angles use radians. Coincidence
suggests alternatives without changing occupancy or declaring one physical opening.

`matchConnectionFrames({source, target, units, angularTolerance, mapping = null,
allowTypeChange = false})` returns an independent complete injective connection-ID
Map. Inference compares authored axes/types, allowing different port positions and
dimensions. It rejects missing/ambiguous correspondence. An explicit Map states
intent and may deliberately change relative geometry; it does not prove geometric
equivalence. Runtime Parts must come from the same installation. Neither Operation
stores metadata or adds constructor fields.

`evaluateExternalTargets({part, units, targets, compatibility, obstacles = [],
mode = 0})` evaluates transient placement candidates:

- Target: `{owner:{namespace,id}, connectionId, type, plane}` with a runtime Plane.
  Namespace is nonempty; owner IDs are nonempty strings or safe integers. No special
  numeric Part-ID encoding is used.
- Required `compatibility(source,target)` receives independent frame/reference
  snapshots and returns a synchronous boolean. Matching types or missing catalog
  definitions do not automatically bypass this policy.
- Obstacles: `{owner:{namespace,id},part}` with runtime Parts. Check the complete
  supplied obstacle set, supported collider meshes/variants and mode-1 additional
  colliders. No stock or assembly is owned by this Operation.
- Results include owner/target/source IDs, cumulative `transform`, independent
  `transformedPart`, `geometryChecked:true` and `blocked`. Incompatible pairs are
  omitted; blocked pairs remain for diagnostics.

Later Aggregation placement rechecks commit-time gates. External inputs and fixed
contacts must be resupplied after loading; they are not saved relationships. No
routing or persistent anchor model is included.

Collision reports inspect primary geometry even when enforcement is disabled,
using the existing display fallback only for a simple empty collider. Directed
flags preserve Collider alternative-availability semantics: one Part may have a
free variant while the other is blocked. Pair reports do not solve simultaneous
variant selection across obstacles. Mode-1 additional colliders remain independent
of the primary flag. Reporting changes neither validConnections nor enforcement.
Surface intersection does not establish solid containment, clearance or engineering
compliance.

## Grasshopper exchange boundaries

The reference target is GH Wasp 0.7.003 for the supported subset. It is not a promise
of full RhinoCommon, Grasshopper UI or general affine-transform parity.

- GH's plane reader uses X/Y and ignores redundant Z; WaspJS validates redundant Z.
- GH's Rule reader can duplicate the first endpoint. Directed rule exchange through
  that reader is therefore limited.
- GH's catalog writer can export initial quantities rather than current stock;
  its reader truncates fractional amounts. For a current GH stock snapshot use
  `catalog.copy().to_data()`. WaspJS cannot infer missing inventory history.
- GH's state reader can reset occupancy and retain string graph keys; trimming can
  leave stale child references. Cross-runtime state continuation needs explicit tests.
- Typed attribute records are the interoperable form. Untyped metadata is a JS
  extension; arbitrary Rhino objects/typed values are not losslessly interchangeable.

Use dataset-specific roundtrips to verify the producer, consumer, units and intended
feature scope. DisCo formats and integrations are outside the supported contract.
