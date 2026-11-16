# WaspJS release notes

<a id="unreleased-source"></a>

## Unreleased

This cleanup is a breaking API boundary after the prepared 0.3.11 snapshot.
Package metadata has not been assigned a new release version; publication and
application adoption are separate actions. Use the migration below when adopting
this source candidate.

### Connection occupancy queries

- Complete the GH `check_blocked_connections` counterpart's connection-origin and
  custom-graph modes on `Aggregation.checkBlockedConnections`. The return value
  remains an independent array of free connection indices; no new API or transport
  fields, automatic slot updates or multi-edge graph semantics are introduced.
- Connection-only mode retains every blocked slot between the same two Parts,
  using position and strict model-unit tolerance without rule/orientation checks.
  Repeated hits no longer have the upstream Python list-removal failure.

### New assembly-editing features

- Add checked detached placement, disconnect/single-Part removal, component
  movement/attachment with directed-rule-safe rerooting, exact-selection runtime
  fragments and authored joint reorientation on Aggregation.
- Add atomic same-library Part replacement/reflow and mesh-free replacement plans
  sharing one frame evaluator. Commit retains required geometry checks; changed
  roots require explicit connection anchors.
- Add advisory frame-analysis/correspondence Operations, transient external-target
  evaluation and read-only directed collider blockage reports. No persistent groups,
  external anchors, catalog exchange or routing is added.
- Index ordered rules once per Part reset, preserving duplicates, runtime selection
  and metadata flags without stale caches or prototype patches.
- Existing core constructors and Full/Light/compact readers/writers stay unchanged.
  Known GH reader/continuation limits remain. Reacquire affected Part/Graph objects
  after a successful edit.

### Consistent modules, names and results

- Aggregation keeps model ownership and a shared internal placement registration
  point. Transport reconstruction/serialization and scoped read-only queries now
  have dedicated internal modules. Manual, random and Field placement retain their
  strategy ordering while sharing stock/ID/graph/parenting/occupancy updates.
- Replace the catch-all Utilities file with focused geometry/collision and
  mesh/matrix/Field/catalog/assembly transport modules. Collision cache ownership,
  numeric predicates and the documented Three.js raycast import side effect remain.
- Move PartCatalog to its own inventory module; Part/AdvancedPart retain their
  related geometry implementation. Root class exports remain single identities.
- Apply camelCase runtime names and the checked-in formatting/import conventions.
  GH transport keys, native fixtures and supported geometry semantics remain.

### Migration: action and Operation results

All exported Operations and fallible assembly actions now return
`{ value, diagnostics }`. Remove handling for `success`/`part`/`error` objects,
boolean action results and `true|string` growth unions. Check `value !== null` and
inspect diagnostic severity/code/path/message. Constructors, pure getters/predicates,
technical model methods and unchecked transport readers retain direct/throwing
prepared-input contracts. Unexpected programming/host exceptions propagate.

| Previous API/result                                           | Current value inside the checked result                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `placeFirstPart`, `placePartAtConnection`: success/part/error | Registered Part; expected failure is null with error diagnostics                     |
| `addFirstPartToAggregation`, `addPartToAggregation`: boolean  | Registered Part                                                                      |
| `removePartFromAggregation`: boolean                          | Array of actually removed Parts                                                      |
| `aggregate_rnd(count)`                                        | `aggregateRandom(count)`: requested, added, completed, reason                        |
| `aggregate_field(count)`                                      | `aggregateField(count)`: same progress shape                                         |
| `modifyParts(target, viewer)`: Promise<void>                  | Promise of result with target/count, added/removed Part arrays, completed and reason |
| `generateRules`: Rule array or throw                          | Rule array value or input diagnostics                                                |
| `createPartCatalog`: PartCatalog or throw                     | PartCatalog value or input diagnostics                                               |
| `getValidSmartAttributes`: nested arrays or throw             | Nested-array value or input/model diagnostics                                        |
| `loadAggregation`: Aggregation or throw                       | Checked compact Aggregation result, like importAggregation                           |

Stopped growth/adjustment retains successful progress and has a non-null value with
`completed: false` and a warning/reason. Invalid input yields null/error diagnostics.
Growth counts/targets must be nonnegative safe integers. A model guard before growth returns null/error diagnostics; a guard after additions preserves progress with a warning/reason. Known domain guards remain
coded; user callbacks and arbitrary overridden methods are not a rollback boundary.

### Migration: runtime names

Use the canonical replacements below; removed names have no compatibility aliases.
These are runtime properties/methods, **not** a JSON field migration. Attribute JSON
and Graph edge records retain their transport keys such as `conn_mask`, `conn_start`
and `conn_end`. Package imports still use the root; source-only helper imports must
use the actual owning modules listed in ARCHITECTURE.md.

| Old runtime name     | Canonical runtime name   |
| -------------------- | ------------------------ |
| `conn_on_parent`     | `connOnParent`           |
| `conn_to_parent`     | `connToParent`           |
| `aggregated_parts`   | `aggregatedParts`        |
| `coll_check`         | `collisionCheck`         |
| `removed_parts`      | `removedParts`           |
| `aggregation_queue`  | `aggregationQueue`       |
| `queue_values`       | `queueValues`            |
| `queue_count`        | `queueCount`             |
| `rnd_seed`           | `randomSeed`             |
| `multiple_fields`    | `multipleFields`         |
| `active_connections` | `activeConnections`      |
| `is_constrained`     | `isConstrained`          |
| `active_rules`       | `activeRules`            |
| `rules_table`        | `rulesTable`             |
| `flip_pln`           | `flipPlane`              |
| `parts_total`        | `partsTotal`             |
| `is_empty`           | `isEmpty`                |
| `add_collider`       | `additionalCollider`     |
| `conn_mask`          | `connectionMask`         |
| `x_count`            | `xCount`                 |
| `y_count`            | `yCount`                 |
| `z_count`            | `zCount`                 |
| `is_tensor_field`    | `isTensorField`          |
| `graph_dict`         | `graphDictionary`        |
| `nodes_attributes`   | `nodesAttributes`        |
| `edges_attributes`   | `edgesAttributes`        |
| `adjacency_const`    | `adjacencyConstraints`   |
| `orientation_const`  | `orientationConstraints` |
| `sub_parts`          | `subParts`               |
| `hierarchy_level`    | `hierarchyLevel`         |
| `is_limited`         | `isLimited`              |
| `is_adaptive`        | `isAdaptive`             |
| `pln`                | `plane`                  |
| `xaxis`              | `xAxis`                  |
| `yaxis`              | `yAxis`                  |
| `zaxis`              | `zAxis`                  |
| `aggregate_rnd`      | `aggregateRandom`        |
| `aggregate_field`    | `aggregateField`         |
| `PlaneToPlane`       | `planeToPlane`           |

No permanent forwarding Utilities module, command facade or legacy result adapter is included.

### Bug fixes

- Recover Light geometry and compact Parts relative to their reusable base's
  existing pose, avoiding doubled placement for transformed definitions. Omitted
  inherited attributes/additional colliders use the same rule; inline placed data
  stays unchanged. Saved cumulative matrices and wire fields are retained.
- Preserve configured scalar Field order for numeric-looking channel names, so
  unassigned Parts use the intended first channel across serialization/reload.
- Diagnose malformed compact child lists/references before reconstruction while
  retaining null/omitted empty-list defaults and textual Part IDs.
- Treat absent inherited object-property names as unknown Part definitions in
  placement/previews while retaining actual Parts with those names.
- Guard null/missing typed geometry payloads before conversion. Checked authoring
  returns diagnostics; technical transforms retain known model errors and preserve
  propagation of unexpected programming failures. Static/opaque metadata is unchanged.

- Stop numeric Part ID allocation after the last safe JavaScript integer instead
  of creating duplicate IDs and overwriting placed records on export. Placement and growth leave the rejected attempt's assembly state, stock and
  Field queues unchanged. A batch
  retains earlier successful additions; existing IDs are not renumbered.
- Shrink assemblies through `modifyParts()` by removing leaves in current sequence
  order. Valid reordered imports now reach lower targets without deleting an
  ancestor's subtree below the target or accessing removed array entries. Viewer
  removals follow successful model edits and include their actual removal set.
- Default null/omitted serialized `Rule.active` to `true`, consistently with checked
  import. Explicit booleans remain unchanged, and raw Full/Light exports can be
  checked-reimported without undefined flag values. Rule-table selection semantics
  and transport field names are unchanged.

## 0.3.11 — prepared, not published

This release candidate adds checked import and authoring workflows and scalar Field
support to the 0.3.10 baseline. It removes redundant Part helpers and changes malformed
input handling, including breaking API changes despite the patch version. Review
the behavior changes below before upgrading. Version 0.3.11
is prepared for review and has not been published.

### New features

- Add `preflightDataset` for runtime producer batches and `importAggregation` for
  explicitly selected core Full/Light or compact JSON. Checked results collect
  contextual input errors, report reader omissions and keep source inputs unchanged.
  Producer checks reuse authoring validators; legacy imports retain separate name,
  collider and Field-budget contracts. No files, application manifests, mode repair
  or additional assembly owner are included.

- Add checked `createFieldGrid`, `createField` and `orientField` workflows: oriented
  mesh bounds, GH resolution/name defaults, configurable allocation caps, explicit
  finite scalar samples and frame orientation. Results use `{ value, diagnostics }`.
  Boundaries are retained without remasking, with a population warning; remasking
  requests and tensors fail explicitly. Growth stays on Aggregation.

- Add checked `getAttributeValuesByName` and `filterPartsByName` runtime queries.
  Attribute lookup uses last-match selection, reports duplicates and distinguishes
  missing from present-empty values while returning independent JSON snapshots.
  Named grouping preserves request/source order, duplicates and input-aligned masks;
  result containers are independent while Part references remain live. No new core
  getters/deconstruction wrappers or application upgrade are included.

- Add checked `createCollider`, `createRule`, `parseRule`, `createAttribute`,
  `createSmartAttribute` and bounded `createAdvancedPart` authoring. Explicit
  validators check geometry, endpoint references, typed values, masks and unsupported
  collections before construction. Results use `{ value, diagnostics }`; existing
  model ownership/capability boundaries remain documented in REFERENCE.

- Add `createPart(options)` and `createConnectionsFromPlanes(options)` as checked
  authoring Operations returning `{ value, diagnostics }`. Reusable checks are
  collected in an internal `src/validation/` layer. Workflows validate inputs, apply
  component defaults and construct independent geometry/connections; errors prevent
  a result and warnings are advisory. An explicit collider is required; automatic
  collider generation is not included. Direct core constructor behavior remains
  unchanged and assumes prepared inputs. Use these Operations for checked authoring;
  no direct-constructor migration or app upgrade is performed.

- Add scalar regular-grid `Field` models and Mode-0 Field-driven aggregation,
  rotated frames, named channels, derived queue lifecycle and Full/Light transport.
  Catalog combinations, boundary remasking and other Field modes remain rejected.

### Bug fixes

- Checked rule creation and dataset preflight report malformed endpoint prerequisites
  as contextual diagnostics instead of dereferencing invalid Parts. Independent
  endpoint errors remain visible and caller inputs stay unchanged.
- Checked import rejects malformed numeric connection references such as `"0-invalid"`
  before legacy reader conversion. Whole decimal integer strings remain supported
  where the reader accepts them; fractions, suffixes, whitespace and unsafe integers
  fail with source paths. Collider geometry references must be in range. Textual
  Part IDs keep their full value. Direct legacy readers retain their existing parsing;
  use `importAggregation` for the checked transport boundary.

### Behavior changes

- Collect Aggregation's serialized list/sequence conversion and reconstructed-state
  integrity checks in internal Utilities, keeping them on the transport path rather
  than adding authoring scans to constructors. Compact loading reuses the positive
  rigid adapter and explicit input/reference checks. Existing `loadAggregation`
  success/throw conventions remain; malformed/duplicate external definitions and
  invalid rule references now fail explicitly with code/path/diagnostics. Valid
  calls need no signature migration. Compact ID normalization remains distinct
  from Part's missing-ID conversion.

- Field constructors now accept prepared grids without bulk authoring scans.
  Use the new Field Operations for checked authoring or `Field.fromData` for records;
  serialized regular-grid rejection remains explicit in transport helpers. Runtime
  scalar replacement, sampling/empty-grid and positive-rigid guards remain.
  Sparse scalar arrays now fail instead of retaining holes. Runtime Field copies
  preserve buffer precision/material sharing without a JSON roundtrip. Remove unused
  internal `pointAt`; inspect `pts[index]` for existing samples. No valid prepared
  constructor signature or transport field changes are required.

- Collect existing getValidSmartAttributes argument validation in explicit query
  validators. Keep its throwing signature, nested arrays, first-match SmartAttribute
  selection and geometric semantics. Malformed aggregation shape and sparse name
  lists now fail explicitly with contextual fields; valid calls need no migration.
  The new generic attribute query's last-match/missing-versus-empty semantics are
  separate and do not replace domain-specific duplicate/module policies.

- Move standard catalog creation checks to explicit workflow validation and serialized
  list/name/flag checks to transport utilities. Direct catalog constructors assume
  prepared lists; use createPartCatalog for checked authoring or fromData for records.
  Runtime stock/update/RNG safeguards remain. Existing createPartCatalog/generateRules
  return types stay unchanged; input errors now include contextual diagnostic fields.
- Malformed rule-generator lists, non-boolean flags and multi-arrow type grammar
  now fail explicitly. Valid defaults, null flags, directed order, duplicate grammar
  entries and empty connection-type names retain their semantics. No migration is
  needed for supported valid inputs; correct malformed input rather than relying
  on incidental coercion/truncation.

- Remove Part/AdvancedPart `returnPartData()` and inherited `assignId()` helpers.
  Read runtime properties directly (`part.geo`, `part.connections`,
  `part.add_collider`) and use `toData()` for transport exports. Set `part.id = id`
  only before registration in an Aggregation; this does not renumber graph/parenting
  references. The runtime inspection object and its mixed reference/copy semantics
  have no replacement wrapper. Code calling the removed methods must migrate.

- Temporarily omit explicitly typed `RhinoCommonObject` values from runtime
  Attribute/SmartAttribute and Part data, including static and mixed lists. Other
  values and attribute envelopes remain. Native payloads are not decoded or
  transformed; retain original exports when native geometry is needed elsewhere.
- Scalar Field validation rejects malformed/out-of-box data. Replacing values
  replaces storage; maxima support negative values rather than GH's -1 fallback.
  Applications adopt this version separately.

### Persistence clarification

Full/Light remains assembly transport, not an exact runtime checkpoint. Reloading
restarts the serialized seed, omits the active Part-type filter and removed-ID
history, and rebuilds derived rule tables/Field queues. No snapshot/restore API is
added. See [runtime-state contracts](REFERENCE.md#persistence-and-runtime-state).

## 0.3.10

### Bug fixes

- Reject false mesh-surface intersections caused by nearly zero-length clipped
  triangle segments at oblique poses. Positive BVH results now require overlapping
  triangle intervals along face-normal and edge-derived separating axes. This
  preserves detection of real thin overlaps without shrinking collider geometry
  or exempting connected Parts. No API or dependency changes.

## 0.3.9 — 23 October 2026

This release aligns the supported JavaScript core more closely with GH Wasp
0.7.003 and adds attributes, graphs, inventory and limited AdvancedPart support.
It includes **breaking API and behavior changes despite the patch version number**.
Application authors should review the migration steps before upgrading.

The comparison baseline is the published npm package **`webwaspjs 0.3.8`**, released
29 September 2026, with source commit `d94a9c40b51dfe80fff828745d050faf1a65aa52`.

### New features

The published package's 21 runtime exports become 23: eight additions and six removals.

| Added export              | Purpose                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `AdvancedPart`            | Parts with an additional collider; limited Mode-1 checks          |
| `Attribute`               | Typed named attribute values, copying and rigid transformations   |
| `SmartAttribute`          | Attributes with connection masks                                  |
| `getValidSmartAttributes` | Query valid typed value groups for placed Parts                   |
| `Graph`                   | Sequence topology and geometric contact graphs                    |
| `PartCatalog`             | Limited inventory and proportional/adaptive weights               |
| `createPartCatalog`       | Catalog construction with component defaults and amount broadcast |
| `loadAggregation`         | Compact reconstruction with external base Parts and rules         |

`Aggregation` also exposes `getBaseParts()` and `getOpenConnectionsForPart(id)`.
These inspect reusable definitions and placed-Part slots, respectively. Existing
scoped placement methods stay on the class.

Mode-0 inventory governs manual placement, random growth and previews. Successful
placements consume quantities; removing registered Parts and descendants refunds
them. Previews do not consume stock. Full/Light data carries remaining quantities.
Mode-1 inventory is unsupported.

Graph state is maintained during placement/removal and preserved during Full/Light
exchange. `Graph.fromAggregation()` can compute a separate geometric contact graph.
Typed Point/Line/Plane/Mesh attributes follow supported positive rigid placement;
opaque metadata is copied without inferring coordinate semantics.

### Breaking API changes: aggregation helpers

The six standalone aggregation functions exported by 0.3.8 are removed. Import
`Aggregation` and call its static/instance methods:

| 0.3.8 function                                                              | 0.3.9 replacement                                                          |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `createAggregationFromData(data)`                                           | `Aggregation.fromData(data)`                                               |
| `getAggregationCatalogParts(aggregation)`                                   | `aggregation.getBaseParts()`                                               |
| `getValidPlacementsAtParent(aggregation, name, parentId)`                   | `aggregation.getValidPlacementsAtParent(name, parentId)`                   |
| `getValidPlacementsAtConnection(aggregation, name, parentId, connectionId)` | `aggregation.getValidPlacementsAtConnection(name, parentId, connectionId)` |
| `getOpenConnectionsForPart(aggregation, parentId)`                          | `aggregation.getOpenConnectionsForPart(parentId)`                          |
| `setActivePartTypes(aggregation, names)`                                    | `aggregation.setActivePartTypes(names)`                                    |

```js
// 0.3.8
import { createAggregationFromData, getOpenConnectionsForPart } from 'webwaspjs';
const assembly = createAggregationFromData(data);
const slots = getOpenConnectionsForPart(assembly, parentId);
```

```js
// 0.3.9
import { Aggregation } from 'webwaspjs';
const assembly = Aggregation.fromData(data);
const slots = assembly.getOpenConnectionsForPart(parentId);
```

There are no helper aliases or silent null-aggregation guards. Ensure an instance
exists before calling its methods. The per-Part slot query returns only rules
selected by `active_rules`, rather than the full live rule-table array. Result
arrays are independent; Plane and Rule objects remain live references.
`getBaseParts()` returns definitions, not placed instances or inventory quantities.

For direct source consumers, the publicApi module and aggregation operations
wrapper are absent, and Utilities does not re-export `generateRules`. Use package-root
imports; rule generation remains a real Operation. These source-path changes do
not require an additional wrapper layer.

### Breaking behavior changes: connections and rules

- Connection frames are right-handed: `X × Y = Z`. The public Plane constructor
  still takes origin/X/Z, but its Y derivation and serialized normal are corrected.
  Import prioritizes X/Y when present and validates redundant Z.
- 0.3.8 readers can reverse Y when reading corrected XYZ output. Upgrade receiving
  applications before exchanging new exports. Do not compensate by rotating the
  viewer or applying an arbitrary global Y-/Z-up conversion.
- Part construction assigns its name and sequential IDs to supplied Connection
  objects in place. Do not reuse the same Connection object across independent
  base Part definitions.
- `generateRules` defaults `selfConnection` to **true**, rather than false. Pass
  an explicit value to choose the intended policy. With false, equal connection
  IDs are excluded even across differently named Parts. Explicit null flags use
  the component defaults.
- Manual placement and candidate queries honor `Connection.active_rules`.
  `Rule.active` remains metadata and does not disable selection by itself.
  Keep `ruleIndex` references to the complete rule table.

Validate representative directed connections, permitted rotations and forbidden
attachments. Product/engineering compatibility still needs authored rules.

### Bug fixes: geometry, copying and export

- Full aggregation export writes placed mesh and collider vertices in assembly
  coordinates. Inline placed geometry is not transformed twice on import. Light
  data reconstructs geometry from base Parts and stored transforms.
- Successive Part transforms record `new × previous` rather than `previous × new`.
  Recheck chained transformations and regenerate exports whose placement history
  depended on the previous behavior.
- Part/Collider copies and transformed Parts own independent geometry buffers.
  Vertex/index edits no longer change siblings or base definitions. Materials keep
  Three.js sharing semantics. Independent buffers increase memory/copy cost.
- Part centers use the area-weighted display surface centroid rather than a rough
  bounds center. Omitted/null `dim` computes distance to all primary collider
  vertices; the 0.3.8 constructor default was `1`. Pass an explicit radius if that
  value is intentional. Imported explicit dimensions are preserved.
- Collider checks share one surface-intersection implementation across direct,
  manual, query and random paths. Composite meshes and alternative colliders are
  handled consistently. Empty simple colliders fall back to the unscaled display
  mesh rather than a 0.99-scaled mesh. Previously accepted/rejected contacts can differ.
- Collision caches preserve source index/vertex buffers and caller BVHs.
  `facesCount` counts triangles correctly. Finite line intersection checks work
  without a nonexistent Mesh method.

A triangle-surface test is not a solid-volume containment or structural-validity
proof. Check contact/clearance cases important to the application. Do not apply
an automatic coordinate repair to every saved file: native GH data and old inline
exports can have different origins. Use trusted source data and explicit roundtrips.

### State, IDs and import validation

- Full/Light state preserves graph, supported occupancy, current inventory,
  `coll_check` and extra metadata. Missing graphs can be reconstructed from parenting.
- Removing a Part removes dependent descendants, cleans graph references and frees
  surviving-parent slots; deleting only one array entry is not equivalent.
- IDs such as `42-beam` remain complete strings instead of being truncated by
  numeric-prefix parsing. Update UI picking, object lookup and persistence to use
  exact IDs. Whole integer strings can still normalize to numbers on import.
- Invalid parent/graph references, duplicate IDs, parent cycles, missing Parts,
  unsupported modes, nonempty Fields and unsupported constraints fail explicitly.
  In 0.3.8, some unsupported fields/modes were ignored. Show clear incompatibility
  messages; do not strip model semantics merely to make a file load.
- Typed transformable attributes follow placement and retain placed Full/Light
  values; static metadata is independently copied. Invalid/unsupported declared
  transformations throw. Dictionaries containing coordinates are not automatically
  interpreted as geometry.

Mode 0 is the main supported scope. Mode 1 is limited to additional-collider checks.
Modes 2/3, field-driven aggregation, Graph-Grammar aggregation, general constraints,
recursive hierarchies and InternalTransform are outside this release's scope.

### Packaging and runtime

- Node.js 18+ and Three.js `^0.169.0` remain the supported requirements.
- ESM and CommonJS are supplied. TypeScript declarations are not included.
- REFERENCE.md and these release notes are included in the npm archive. Prepack
  builds fresh bundles. Bundler metadata preserves the documented import side effect
  that installs the shared Three.js raycast adapter.
- Browser rendering remains a consumer concern; Visualizer requires DOM/WebGL.
  Importing the model in Node does not create a renderer.

### Application migration checklist

1. Pin the intended `webwaspjs` release and supported Three.js version; use matching
   documentation. Replace the six standalone helper imports with class calls.
2. Check representative Part definitions, ownership of Connection objects, rules,
   rotated attachments and exact ID handling. Choose explicit rule-generation flags.
3. Load/export/reload Full and Light data. Verify placed geometry, transformed
   attributes, active slots, parenting and graph; avoid applying placement twice.
4. Preserve supported inventory and AdvancedPart data. Reject unsupported feature
   combinations visibly. Test actual placed counts when growth stops below a target.
5. Check collision/contact behavior, copy isolation and memory use on real models.
6. If using inventory, test exhaustion and deletion refunds. Do not confuse a UI
   product catalog with core PartCatalog stock.
7. Exercise manual placement, random growth, removal, save/reload and browser picking
   in the application before adopting the package in production.

A serialized seed does not restore the random cursor, and equal GH/JS seeds do not
produce identical sequences. Compact data requires external bases/rules and carries
less state; use Full/Light for inventory and placed attributes. Current GH readers
also have rule-endpoint, occupancy and fractional-inventory limitations described
in the [reference](REFERENCE.md#grasshopper-exchange-boundaries).
