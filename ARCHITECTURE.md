# WaspJS architecture

WaspJS owns supported discrete-assembly models, geometry, rules and placement.
Applications own files, UI, selection, undo and product policy. Public imports come
from the package root. Internal source files are not package subpaths.

## Dependencies and ownership

| Area                                                                                | Responsibility                                                                                                          |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `src/core/aggregation.js`                                                           | The single assembly owner: strategies, inventory gates, registration/removal, Field queues and host target coordination |
| `src/core/aggregationQueries.js`                                                    | Read-only global/scoped candidate and connection evaluation; preserves each scope's work and ordering                   |
| `src/core/transport/aggregationModel.js`                                            | Full/Light reconstruction and Full/Light/compact serialization; invoked by Aggregation's existing methods               |
| `src/core/transport/aggregationData.js`                                             | Record list/order normalization, ID conversion and reconstructed graph/parent/slot integrity                            |
| `src/core/part.js`                                                                  | Part geometry, placed state, copy/transform and the related AdvancedPart subclass                                       |
| `src/core/partCatalog.js`                                                           | Independent remaining inventory, weights, sampling and atomic updates                                                   |
| `src/core/geometry/collision.js`                                                    | Private Float32/BVH cache, invalidation and surface/line/distance predicates                                            |
| `src/core/geometry/meshes.js`                                                       | Independent mesh buffers, centroids and oriented bounds                                                                 |
| `src/core/geometry/transforms.js`                                                   | Frame mapping and positive-rigid host guards                                                                            |
| `src/core/geometry/attributeValues.js`                                              | Supported typed Attribute geometry transformation                                                                       |
| `src/core/transport/meshData.js`, `matrixData.js`, `fieldData.js`, `catalogData.js` | Transport conversion/checks for their respective records                                                                |
| `src/operations/`                                                                   | Checked host-independent authoring/import/semantic workflows, using existing models                                     |
| `src/validation/`                                                                   | Explicit authoring/import/query policies and contextual diagnostics; no assembly ownership                              |
| `src/contracts/results.js`                                                          | Internal result/diagnostic vocabulary and known model errors; independent of workflow validation                        |
| `src/core/visualizer.js`                                                            | Optional DOM/WebGL display helper and renderer lifecycle                                                                |
| `src/types/index.js`                                                                | JSDoc shapes, not generated declarations or a runtime schema                                                            |

Operations use validators and core. Validators inspect prepared models and technical
helpers. Core never imports Operations or workflow validation. Technical helpers
have narrow dependencies: mesh/matrix conversion and collision use Three.js;
frame/attribute/Field adapters use the corresponding model/geometry support.
Aggregation transport receives the Aggregation constructor rather than importing
the owning class back, avoiding a dependency cycle. Each class has one implementation
and package export identity; there is no Utilities forwarding facade or duplicate
command API.

Serialized Plane record-shape checks run in `src/validation/` before checked
workflows call the prepared reader. Plane retains its existing finite-coordinate,
degeneracy and frame-canonicalization guards; constructor-wide authoring checks
are not added to the model.

## Assembly changes

JS-specific assembly editing uses `aggregationEditing.js` for staged forest edits,
component transforms/attachment, fragments and joint orientation.
`aggregationReplacement.js` shares one pose evaluator between replacement previews
and geometry materialization/commit. `aggregationCollisions.js` and
`geometry/placementCollision.js` provide read-only reports and shared collider choice.
`ruleIndex.js` derives ordered tables once per reset invocation, observing in-place
rule edits without retained caches or a new revision protocol.

Staged edits copy affected instances and commit through Aggregation, invalidating
derived queues only after success. Existing constructors and transport readers/
writers are unchanged. Runtime fragments, advisory frame groups, pose-only plans
and per-call external targets are not persisted model extensions. Operations validate
frame analysis and external compatibility policy without owning another assembly.

Manual, random and Field strategies select/check candidates. `_registerPart` is
the shared internal commit point for a successful candidate: reset rule state,
debit inventory, assign a safe ID, update parenting/graph/slots, register the Part
and invalidate the derived Field queue. Candidate previews never register or debit.
Field priority ordering and random draws stay in their respective strategies.

Removal validates inventory refunds before changing the model, follows parent links
to remove dependent descendants, and updates graph/occupancy/stock/queue state.
`modifyParts` chooses leaves when shrinking toward a count and coordinates the
supplied viewer after successful model edits. Its host callbacks do not provide
rollback or an application undo stack.

Transport restores saved assembly state and validates its relationships separately
from authoring policy. Persistence retains the documented subset; it is not an
exact RNG/filter/history checkpoint. See [REFERENCE](REFERENCE.md).
Reusable geometry already contains its base pose. Omitted-geometry and compact
reconstruction use the saved instance transform relative to that base transform;
the shared internal geometry helper guards inversion without becoming an authoring
validator. Inline placed geometry/attributes remain authoritative.

## Names, data and results

Runtime methods, fields and local variables use camelCase; classes use PascalCase.
GH wire records retain their serialized keys. Part attribute JSON and Graph edge
records are transport data, so keys such as `class_type`, `conn_mask`, `conn_start`
and `conn_end` remain in those records. Conversions between runtime and wire names
are explicit. Upstream correspondence is recorded in file/function comments, not
enforced through mixed JavaScript naming.

Fallible workflow Operations and assembly actions return `{ value, diagnostics }`.
Growth/target adjustment returns actual progress and an optional normal-stop reason.
Pure getters/predicates return direct values. Constructors, technical model methods
and unvalidated transport readers keep direct/throwing contracts for prepared inputs.
Expected guards carry diagnostic codes; unexpected implementation/host errors propagate.
The complete current contracts belong in [REFERENCE](REFERENCE.md), and breaking
migration guidance belongs in [RELEASE_NOTES](RELEASE_NOTES.md).

## Geometry initialization and compatibility

The collision module installs the documented `three-mesh-bvh` raycast adapter on the
shared Three.js Mesh prototype. Its own acceleration caches remain private and never
replace caller-owned indices, buffers or BVHs. The root bundle remains marked as
having this import side effect. Geometry is model-local, not scene-parent space;
surface intersection does not imply solid containment or universal contact parity.

GH-Wasp is the reference for supported behavior, not a requirement to reproduce its
file grouping or defects. Inventory is deliberately separated from GH's `parts.py`
grouping. JavaScript ID/state handling and checked workflows retain their documented
differences. Deferred modes/constraints/hierarchies and general native geometry do
not become supported through this organization. Existing reference fixtures provide
bounded regression evidence; see [CONTRIBUTING](CONTRIBUTING.md) for verification.
