# ReUI comparison source

Source: https://reui.io/r/radix-nova/data-grid.json, retrieved 2026-10-19.
Upstream: https://github.com/keenthemes/reui/tree/main/registry-reui/bases/radix/reui/data-grid

Only core, table, virtualization, i18n and pagination source was copied for this isolated comparison. Pagination chrome is shared with the baseline for consistent comparison. Drag-and-drop and spreadsheet editing are not included.

Local adaptations: registry imports point to sibling files; `cn` uses the existing project utility; existing project Button/Checkbox/Spinner/Select/Skeleton are reused; IconPlaceholder maps to Lucide. Four unused upstream bindings/type parameter names were cleaned up for the project's strict TypeScript settings. The upstream `use no memo` directives remain inside this experiment only; production compiler configuration is unchanged.

The 10,000-row data is synthetic. The baseline uses 50-row pagination and ReUI uses virtual scrolling. Both use the same TanStack feature bundle and column definitions to isolate rendering/interaction differences. This is not a bundle-size or performance benchmark.
