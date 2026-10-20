# Dice UI integration audit — 2026-10-20

This is a source-based integration assessment, not acceptance of additional components.
No new component package was installed in this audit.

## ReUI retirement

- No ReUI dependency was found in the main npm manifest or lockfile. ReUI had been
  distributed as copied source, so an npm uninstall would not remove it.
- After a seven-file dry run and user confirmation, removed the six files in
  `vendor/reui` and `src/components/reui/data-grid/features.ts` (171719 bytes).
- Backup: `.test-temp/reui-removal-backup.zip`. Historical comparison experiments
  retain their own licenses and source; they are not part of the production import graph.
- The Dice preparation script now reads independent registry snapshots in
  `vendor/diceui/upstream` and reproduces all previously verified outputs byte for byte.
- The boundary check rejects retired source directories, main npm dependency names,
  production imports, and CSS scans. Guard strings and historical records are intentional.
- Verification: TypeScript and the table boundary check pass; the main lockfile has
  zero ReUI package entries; the backup contains exactly seven files. Replaying the
  independent snapshots leaves Stepper, Sortable, direction and manifest byte-identical.

## Recommended next integrations

| Priority    | Component         | Verified application use point                                                                                                 | Benefit                                                                  | Boundary / acceptance                                                                                                                                                                                                                                                    |
| ----------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First       | Combobox          | `src/pages/NlpPage.tsx` cached tokenizer selector; `src/pages/nlp/EmbeddingLabPage.tsx` vector collection selector             | Search long names and navigate with keys                                 | Bind the existing model/collection identity, not free text. Cover empty/loading/error options, IME input, reopening current selection and changed available items. Do not replace every short select.                                                                    |
| First       | Action Bar        | `src/pages/ModelResourcesPage.tsx` selected repository files; `src/components/nlp/DatasetComparison.tsx` selected review pairs | Keep count and batch actions visible in long lists                       | Reuse existing selection and commands; preserve the 32-pair review cap, busy disabling, selection invalidation and saved snapshot scope. Position within the workbench without covering task status or final rows.                                                       |
| Next        | Faceted           | `src/pages/agent-trace/AgentTracePage.tsx` source/project filters, or report status filters in `DatasetComparison.tsx`         | Searchable option popover and visible selected values                    | The session library currently filters source/project in the frontend. Preserve that owner; any multi-select extension needs explicit within-field OR and between-field AND semantics. Do not confuse this with backend timeline event filters or add a second URL owner. |
| Next        | Existing Sortable | `src/components/DecisionQuestionEditor.tsx` grade ordering currently uses move buttons                                         | Extend the already installed, locally fixed Dice ordering implementation | Preserve grade identity, score/weight association, keyboard focus and move buttons. Do not turn numeric grade meaning into display order accidentally.                                                                                                                   |
| Conditional | Key Value         | `src/pages/settings/config-forms/EnvConfigForm.tsx` non-secret profile values                                                  | Add structured entry and optional bulk paste                             | Current form includes secret-variable rules and profile identity. Do not flatten these into a plain map. Keep TanStack Form, Zod, dirty state, explicit save and Credential Manager handling. Source adaptation is required; not a drop-in replacement.                  |

Official references checked:

- [Combobox](https://diceui.com/docs/components/radix/combobox): search input,
  controlled value, manual filtering, multiple selection and virtualization examples.
- [Action Bar](https://diceui.com/docs/components/radix/action-bar): selected-item
  actions, selection count and toolbar keyboard navigation.
- [Faceted](https://diceui.com/docs/components/radix/faceted): searchable single/multiple
  options, async/manual filtering and badges.
- [Sortable](https://diceui.com/docs/components/radix/sortable): the installed source
  remains behind the project entry point and includes the local keyboard-drag fix.
- [Key Value](https://diceui.com/docs/components/radix/key-value): editable key/value
  pairs, validation and paste formats. Its React Hook Form example is not a reason
  to replace the application's TanStack Form.

## Do not add by default

- Selection Toolbar handles **text selection**, whereas Action Bar handles **selected
  records**. These are different use cases; it should not implement file/row bulk actions.
- Tags Input is useful for a plain string array. Proxy rules currently include comments,
  and environment variable definitions carry secret flags. Replacing those rows with
  tags would lose metadata. Navigation configuration's Chinese “标签” is a single link
  label, not a tag array. [Official Tags Input](https://diceui.com/docs/components/radix/tags-input).
- File Upload should not replace the shared FileDropzone. The existing Windows path
  authorization, validation, same-file reselect and import callbacks remain required.
- Command Stack / another command system should not duplicate existing command and
  shortcut entries without a concrete nested command workflow.
- Generic Timeline, Compare Slider, charts and gauges do not replace the existing
  agent resource timeline, VisualComparePreview, or TanStack charts merely for branding.
- Full editable Data Grid is reserved for a real cell-editing workflow. Read-only
  reports do not need clipboard writes, undo history or cell-range selection.

## Sequencing

Start with one tokenizer Combobox and one repository-file Action Bar. Compare the
actual flows in both themes before widening usage. Faceted follows only where long
option lists or multi-condition work justify it; the existing Sortable can expand
independently after confirming grade semantics. Key Value remains a separate form task.

## Accepted batch implementation

The tokenizer Combobox and repository-file Action Bar are now connected to their
production pages. Their source provenance, local adaptations, acceptance fixture and
behavior boundaries are recorded in `docs/dice-ui-migration.md` and `vendor/diceui/README.md`.
Other candidates above remain proposals; this batch does not install them.
