# DataGrid migration

2026-10-19

## Scope

All 53 production table instances now use the shared DataGrid boundary: 52 reporting grids and one typed EC2 grid, across 36 consuming files. The shared table layout helpers also use the new primitives. Production consumers no longer import `ui/table`, and native `table` / `tbody` elements under `src` are confined to the compatibility primitives.

Coverage includes EC2, ports, code statistics, Parquet / SQL previews, DLL dependencies, LLM benchmark results, Agent Trace reports and pricing settings, font diagnostics, tool version selection, CLI parity settings, Blob / contour results, and the NLP dataset, tokenizer, embedding, retrieval, Unicode, and text-metrics reports.

## ReUI source and application boundary (historical)

The current production adapter has migrated to Dice UI. See [Dice UI migration](dice-ui-migration.md).
The ReUI integration and acceptance below describe the previous implementation.

The official registry source is installed in `vendor/reui`, with its MIT license and a local-change record in `vendor/reui/README.md`. This is source distribution, not an npm dependency. Only the provider, feature contract, standard table renderer / composable rendering parts, localization, and Lucide adapter are installed. The migration adds no Base UI, icon-set, or drag-and-drop dependencies.

The production adapter in `src/components/ui/data-grid.tsx` uses the actual ReUI `DataGrid`, `DataGridTableBase`, and `DataGridTableBody`, backed by ReUI's `dataGridFeatures`. It retains application-specific cell/header rendering rather than forcing report controls into an incompatible default cell shape. It is an adapted ReUI composition, not an untouched copy of the default ReUI example.

The third-party source has a separate compiler boundary outside `src`, like an installed UI dependency. Upstream compiler directives remain in that source. The application compiler configuration is unchanged, and no application component receives a new `use no memo` directive. Application renderers read the v9 React-facing table wrapper, which publishes a new reference when subscribed state changes.

The source compatibility changes are limited to native attribute forwarding and an optional colgroup override. These retain accessible table names, body attributes, semantic row headers, merged cells, and the existing report layout. Named Lucide imports avoid importing the entire icon namespace.

## Interfaces

- `DataGrid<T>` owns the TanStack table instance and accepts typed source rows, stable row IDs, and column definitions. It supports sortable raw values, fixed identity/action columns, mouse and keyboard resizing, and optional virtual rendering.
- `DataGridRecords` adapts formatted report rows. Each record has an ID, semantic cell elements, and an optional row renderer. Nested cell arrays are flattened without evaluating components. Sorting, filters, pagination, exports, edited inputs, empty states, and row highlights retain their existing business owner.
- `ui/table.tsx` contains deprecated aliases only, for external previews / consumers. It has no separate table implementation.

The adapter's `cell` callback returns the complete semantic `th` or `td`, unlike the default ReUI column-content callback. Use the production adapter's types when adding a consumer; use the retained upstream renderer when composing directly against the upstream API.

## EC2

EC2 now uses typed column definitions. Alias stays fixed on the left and actions on the right. Alias, instance ID, type, status, and IP support sorting. Columns support pointer resizing, arrow-key resizing, Home / End limits, and double-click reset. Large lists retain bounded virtual rendering with 56-pixel rows and stable configuration keys.

Row identity uses the configuration key, not the potentially repeated AWS instance ID. All cloud-operation callbacks, tenant selection, confirmations, error handling, and the existing global action lock stay in `Ec2Page`. Opening a row menu keeps the action trigger visible even when focus moves into a portal.

The migration does not introduce batch cloud operations, spreadsheet editing, cell-range selection, or drag-to-reorder. Registering a library feature is not evidence that its business interaction has been implemented.

## Verification

`scripts/check-data-grid-migration.mjs` audits production table entry points and compiler-boundary regressions. `tests/data-grid.test.tsx` covers updated row callbacks / disabled controls, semantic row headers, changing matrix dimensions / empty states, numeric sorting / resizing, and EC2 identities after sorting.

The isolated browser acceptance page at `experiments/tanstack-table-demo/migration.html` imports the production components and runs with React Compiler enabled. Its EC2, code-statistics, and version data are test fixtures; its EC2 actions do not call AWS. It is not registered as an application route.

Acceptance checks cover sorting, keyboard resizing / reset, updated action state and menu targets, 10,000-row virtualization through the final row, pagination followed by filtering, version selection, and empty results. Browser evidence does not establish native Tauri or real-cloud acceptance.

Two Vitest attempts failed while starting a worker, before any test assertions ran. Keep this separate from the browser acceptance result. Native desktop and real AWS operations remain unverified.

Final results:

- Production-entry audit: three consecutive passes, each reporting 52 reporting grids, one typed grid, and 36 consuming files; a final follow-up audit confirmed the same inventory.
- React Compiler-enabled browser acceptance after connecting the actual ReUI source: three consecutive passes. Each 10,000-row run mounted 24 body rows at the initial viewport and reached row 10,000. No warning/error logs appeared during these runs.
- Pointer resizing separately changed the alias column from 200 to 260 pixels, reflected in both the accessible width value and the rendered colgroup.
- Full project TypeScript check: passed. An earlier unrelated ResourceGraph error was no longer present in the final check; this migration did not edit that file.
- All migrated production files passed the compiler ESLint configuration with zero warnings. The final shared-boundary / regression-test lint also passed after the ReUI integration.
- Desktop / narrow-window light-theme and settled desktop dark-theme screenshots were captured and visually reviewed. Page checks found no console errors or document-level horizontal overflow. The screenshot utility reported a temporary Chrome-profile cleanup lock after saving the images; that cleanup error is separate from the page result.

Evidence is under `C:/Users/Administrator/.codex/visualizations/2026/10/10/01a12637-0570-7832-bcee-08f8f94ac88e/datagrid-migration/`. `final-light/page-1600x1000.png`, `final-light/page-500x900.png`, and `final-dark-settled/page.png` show the production EC2 component with fixture data.
