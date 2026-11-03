# Developing WaspJS

This repository builds the `webwaspjs` package. A standalone clone is sufficient.
See [README](README.md) for usage, [REFERENCE](REFERENCE.md) for current contracts,
and [RELEASE_NOTES](RELEASE_NOTES.md) for version changes and migrations.

## Setup and checks

Node.js 18+ is required. CI runs Node 18, 20, 22 and 24; publication uses Node 24.
Install the locked development dependencies:

```sh
npm ci
npm run lint
npm test
npm run build
```

Tests use Vitest and checked-in reference fixtures. Builds produce ESM/CommonJS
bundles and source maps in ignored `dist/`. TypeScript declarations are not generated.
Changes to browser rendering require browser checks in addition to core tests.

## Source layout

- `src/core/`: model classes, technical utilities, host adapters and viewer.
- `src/operations/`: host-independent domain workflows using core behavior.
- `src/validation/`: explicit reusable input checks and workflow diagnostics, called by Operations.
- `src/index.js`: public exports; internal adapters stay private.
- `src/types/index.js`: JSDoc shapes, not runtime validation or declaration files.
- `src/tests/`: behavior regressions and reference fixtures.

Aggregation is used through its constructor, static loader and instance methods.
Operations contribute domain workflows rather than mirroring class methods.
Preserve provenance/license notices. Use English source comments and concise JSDoc
for purpose, inputs, defaults, results and limitations. Align core class structure
with the corresponding GH Wasp module where practical. Distinguish JavaScript
tests from native Rhino/Grasshopper measurements.

## Validation responsibilities

Keep core models and algorithms close to their GH-Wasp counterparts. Direct core
constructors accept prepared inputs; they are not comprehensive validation or
transaction boundaries. Retain upstream checks and necessary documented algorithm/
host-adapter guards, but do not add bulk authoring scans to every constructor.
Core must not import Operations or the workflow validation layer.

Collect reusable workflow checks in `src/validation/`. Operations call them, apply
component defaults/broadcasting, prepare ownership and invoke core. Dataset producer
preflight composes those checks. Validators and diagnostic utilities remain
internal rather than creating another package-root API. Applications own UI/session
controls, files and domain-specific product policy.

Checked Operations return `{ value, diagnostics }`, with severity/code/path/message
issues, no partial result on error, and optional warnings on success. Creation checks
run before construction and copy caller-owned connections/geometry before core can
assign owners. Construction failures or invalid computed results return no model.
Existing core/Operation return conventions remain unchanged.
Check prerequisite shape before dependent reference access; collect unrelated
issues without hiding programming errors behind a blanket catch. Checked imports
inspect complete numeric reference tokens before legacy reader conversion.

Review pre-existing helpers as well as new code. Audit actual library/consumer uses
before retaining a GH-derived interface. A GH deconstruction reader or a setter
that only mirrors an exposed property does not need a JavaScript wrapper solely
for symmetry. Remove unused redundant interfaces within an explicit scope, update
callers/types/tests, and put migration guidance in RELEASE_NOTES. Runtime inspection,
JSON serialization, input normalization and validation are different responsibilities.

Distinguish transport conversion from validation: ID coercion belongs with serialization utilities and may be called
by fromData, while authoring checks belong in the explicit validation layer. Domain
algorithms and necessary unsupported-feature/runtime guards need separate decisions.

Each slice must review its affected core against the upstream reference, place
checks deliberately, remove duplicated workflow validation and preserve valid core
behavior. Record retained/moved checks and document prepared-input assumptions.
Test checked Operations/validators for malformed inputs and failed-input preservation,
and use existing direct-core regressions for valid behavior/ownership. Do not require
all direct calls to reject the same inputs or emit the same diagnostics. Unrelated
models stay outside a slice; record rather than silently remove existing guards.

## Documentation

README, REFERENCE and this contributor guide describe current behavior.
Keep previous-version comparisons, removed interfaces and migration instructions
in RELEASE_NOTES.md. Use public links and repository-local paths only. Public
usage instructions must work without neighboring repositories or private tooling.

## Release verification

The npm package contains `dist`, REFERENCE.md, RELEASE_NOTES.md, README, LICENSE.txt
and package.json. The `prepack` hook builds fresh bundles:

```sh
npm pack --dry-run
npm pack
```

Install the archive in an isolated consumer with `three@0.169.0`. Check ESM/CommonJS
exports, the README assembly example, Full/Light roundtrips and representative data.
Check bundling retains the documented import side effect. Run the supported Node
matrix and inspect archive content, source maps and dependency resolution.

Before publication:

1. Confirm package.json and lockfile root versions agree and the version is unused
   on npm. Complete review, tests and release notes.
2. Integrate the reviewed release-preparation branch into main.
3. When publication is explicitly authorized, create and push the matching stable
   tag, such as `v0.3.11`, after the source commit is on the remote.
4. Confirm the release workflow and npm package artifact complete successfully.

The [release workflow](.github/workflows/release.yml) checks that the pushed tag
matches the stable package version, then runs checks and publishes using npm
Trusted Publishing. The npm publisher must identify this repository and workflow;
GitHub needs the workflow's OIDC permission. Package publication and app upgrades
are separate actions. Local packing does not publish.
