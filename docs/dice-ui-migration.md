# Dice UI migration

## Scope

The production ReUI dependency was confined to the shared DataGrid composition.
The adapter now uses the Dice UI DataTableLayout subscription and a scoped TanStack
Table v9 feature bundle, preserving the existing business-cell contract. It does not
install the complete spreadsheet Data Grid or claim its editing features.

| Area                | Production outcome                                                                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables              | All 52 reporting grids and 1 typed grid in 36 consuming files continue through the same DataGrid entry point. Sorting, numeric comparators, sizing, fixed columns, custom rows, semantic cells, before/after rows and application-owned virtualization remain. |
| Step navigation     | DatasetLabPage uses Dice Stepper through `src/components/ui/stepper.tsx`. Dataset readiness, current step, cached results and navigation remain page-owned. Manual activation supports moving focus without changing the step.                                 |
| Ordering            | CvBenchPage uses Dice Sortable with separate handles. Dragging changes the existing pipeline order. The previous move buttons and focus recovery remain available.                                                                                             |
| Filters             | No production ReUI Filters component existed. Report/API filters remain with their current owner; Dice's URL-based table filtering is not added as a second state owner.                                                                                       |
| Number input        | No production ReUI Number Field existed; Dice's current catalog does not provide the same standalone number field. Existing numeric bounds and form validation are retained.                                                                                   |
| Tree / autocomplete | No production ReUI Tree or Autocomplete import existed. Existing resource selection is not replaced solely to change a library name.                                                                                                                           |

The earlier ReUI comparison experiments, upstream license and source records remain
for reference. Following a seven-file dry run and explicit user confirmation,
`vendor/reui` (six files) and `src/components/reui/data-grid/features.ts` were removed.
A pre-removal archive is at `.test-temp/reui-removal-backup.zip` (171719 source bytes).
Production CSS scans only the three installed Dice TSX sources, not the historical
sources or registry snapshots. The main npm manifest and lockfile contained no ReUI
package to uninstall; shared dependencies used by Dice and the app remain.

## Source and adaptations

See `vendor/diceui/README.md`, `LICENSE`, and `upstream/manifest.json` for the registry
responses and checksums. The Stepper carries forward the experiment's immutable Map
updates and stable registration fixes; these are local changes, not an upstream claim.
The default Dice pagination, Nuqs URL state and table toolbar are not installed.
The preparation script now reads exclusively from `vendor/diceui/upstream`, without
depending on the historical comparison experiment. Regenerated Stepper, Sortable,
direction and manifest match the previously verified outputs byte for byte.

Dependencies added for Stepper and Sortable: Base UI React/utils and dnd-kit
core/sortable/utilities/modifiers. No paid resources are used. Main application
business state is not moved into a vendor store.

## Evidence

- TypeScript passes after the production adapters and workflow imports are connected.
- Static table boundary check: 52 reporting grids, 1 typed grid, 36 consumer files;
  additionally rejects production imports from ReUI source or the old feature entry.
- DataGrid regression: 4/4 passes. The test file now explicitly cleans up each mount,
  so prior test cells do not contaminate later assertions.
- CV page regression: 7/7 passes. OpEditor regression: 22/22 passes.
- Browser, React Compiler enabled: numeric state updates, text sorting, keyboard column
  resize 200 to 216 and reset, 10,000-row virtual list with 18 mounted table rows at
  initial measurement, and last record `计算节点-10000` reachable at scrollTop 559536.
- Browser fixed-column check: horizontal scrollLeft 0 to 618; first column left stayed
  37 and last action column right stayed 1213.
- Actual dark table screenshot: `experiments/tanstack-table-demo/evidence/dice-table-dark.jpg`.
- Dataset workflow: 2/2 passes, including actual generation calculation and retaining
  results across analysis changes. Initial worker startup timeouts were retried as a
  single-file run and are not counted as passing tests.
- Browser real dataset workflow: later steps disabled before input; explicit acceptance
  input unlocks them; Right moves focus without activating; Enter selects step two;
  Next reaches step three. The isolated preview scans the actual page CSS sources.
- Browser real CV workflow: Space, Up, Space on the second handle changed the DOM order
  from HSV/gray to gray/HSV and updated the move-button boundaries. This first reproduced
  a local Dice defect: KeyboardSensor prevents the activator Space, so the upstream
  defaultPrevented guard skipped committing the order. The local copy removes that guard.
- Browser pointer drag: moving the short gray operation past the center of the taller
  HSV operation committed the reverse order, verified from real DOM groups. Earlier
  shorter motions did not cross the center-based collision threshold and are not passes.
- Actual workflow screenshots: `dice-stepper-dark.jpg` and `dice-sortable-dark.jpg` in
  `experiments/tanstack-table-demo/evidence`.
- ESLint and compiler lint on changed production components pass; formatting passes.
  Production build passes (existing OpenCV dynamic-import warnings remain).
- Native Windows Mica and system high contrast are not established by browser acceptance.

## Local review

Run the existing compiler-enabled migration preview:

```powershell
node node_modules/vite/bin/vite.js --config experiments/tanstack-table-demo/migration.vite.config.mjs
```

Table: http://127.0.0.1:5221/migration.html

Real workflow pages in an isolated MemoryRouter with explicit acceptance-data loader:
http://127.0.0.1:5221/dice-controls.html

## Tokenizer Combobox and repository file Action Bar

The accepted next batch is connected to production in `NlpPage` and
`ModelResourcesPage`. Only cached tokenizer IDs can be selected; arbitrary query text
never becomes a tokenizer load or download request. Cache loading, empty results and
read failure/retry are visible. Existing shared text, comparison tabs and encoding
cancellation remain in place.

The repository Action Bar appears for selected files. It uses the existing resolved
repository/source/SHA and snapshots filenames before transfer. Busy state disables
clear/download; failed or completed transfers retain selection for recovery. Clear
returns focus to Select All. Escape is scoped to the toolbar, so closing another
control does not discard file selection. Changing repository inputs still invalidates
the listing and hides its actions.

Review fixture: http://127.0.0.1:5221/dice-selection.html
This uses the production domain components with explicit local acceptance data and
callbacks, and never downloads files. Browser evidence is saved under
`experiments/tanstack-table-demo/evidence/dice-selection-{light,dark}.jpg`.
Light/dark flyout, long model name, search without commit, keyboard selection and busy
buttons were inspected in the actual browser. This is a local component visual review;
native Mica/high contrast and a real remote transfer are separate acceptance layers.

Validation for the final selection-control implementation:
- Three consecutive successful targeted runs: 4 control tests (39.67s), then the
  complete 23-test selection/NLP/repository set twice (78.13s, 64.54s).
- The final 23-test set covers cache retry without download, query/IME/keyboard
  behavior, failed transfer selection retention, clear focus recovery and stale
  repository invalidation, alongside existing page workflows.
- TypeScript, scoped ESLint, scoped React Compiler ESLint, Prettier and scoped
  diff whitespace checks passed. DataGrid migration guard passed (52 reporting,
  1 typed, 36 consumers). No full build or full test suite was run for this batch.
- Earlier runs encountered a 5-second paging-test timeout and worker-startup
  timeouts under host load; the final page runs use the repository's 30-second
  test allowance and one worker. These earlier attempts are not counted as passes.
