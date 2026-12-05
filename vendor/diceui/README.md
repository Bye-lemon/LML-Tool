# Dice UI application source

Source: https://diceui.com/r/data-table.json, retrieved 2026-10-20.
License: MIT, retained in LICENSE. The complete registry response is retained in
`upstream/data-table.snapshot.json`; it is evidence, not an additional runtime dependency.

`data-table.tsx` adapts the upstream `DataTableLayout` subscription and table composition.
The application supplies the existing header, complete semantic cells, custom rows,
virtual spacers and before/after rows. The default pagination, URL state, filter menus,
selection UI and spreadsheet interactions are not installed by this migration.
`data-table-features.ts` derives the feature bundle from the same registry, keeping only
the application's table features, adding column resizing and the existing numeric sort.
Fluent primitives and application-owned virtualization remain in the shared DataGrid.
This is an adapted composition, not the unmodified complete Dice Data Table or Data Grid.

`stepper.tsx` and `sortable.tsx` are reproduced from the independent registry responses in
`upstream/` using `scripts/prepare-dice-migration.mjs`. Stepper retains the local immutable Map and stable registration
fixes documented there; the icon is replaced by the project Segoe Fluent Check. Both use Base UI internals.
Stepper trigger pill variants are removed so the application Fluent corner radius applies.
Production imports go through `src/components/ui/stepper.tsx` and `sortable.tsx`.
The dataset workflow remains the owner of readiness and selected step; the image
pipeline remains the owner of operation order. Existing move buttons remain available.

Sortable removes the three `activatorEvent.defaultPrevented` early returns. dnd-kit
KeyboardSensor itself prevents the initial Space default; treating that as cancellation
announced a move but skipped the actual onValueChange. Browser reproduction and the
post-fix real DOM order are recorded in the migration document.

## Tokenizer and repository selection (2026-10-20)

`combobox.tsx` and `action-bar.tsx` are adapted from the official Dice UI Base registry at
commit `061d7b67ef233c531f2c86448741f0b37b3d3583`. Complete source snapshots and source
URLs are retained under `upstream/`; run `node scripts/prepare-dice-migration.mjs` to
reproduce local adaptations. Combobox uses the MIT npm primitive `@diceui/combobox@2.0.0`.
Public imports remain under `src/components/ui/`.

Combobox uses project Fluent semantic fills and flyout styles. TokenizerPicker owns
transient query/open state separately from the selected cached model, so initial values
remain visible before item registration. IME confirmation does not submit an option.
Action Bar adds an inline sticky mode and scopes Escape handling to its own root. It
retains upstream toolbar keyboard navigation; repository actions prevent automatic
close so async transfers and errors retain the selection. Production state and IPC
remain owned by the existing pages.
