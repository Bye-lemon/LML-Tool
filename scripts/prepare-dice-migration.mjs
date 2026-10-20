import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { URL } from "node:url";

const target = new URL("../vendor/diceui/", import.meta.url);
await mkdir(new URL("upstream/", target), { recursive: true });
const sources = [];
for (const name of ["stepper", "sortable", "combobox", "action-bar"]) {
  const snapshot = new URL(`upstream/${name}.snapshot.json`, target);
  const registry = JSON.parse(await readFile(snapshot, "utf8"));
  let source = registry.files[0].content
    .replaceAll('from "cn"', 'from "@/lib/utils"')
    .replaceAll("@/registry/bases/base/ui/direction", "./direction");
  if (name === "stepper") {
    source = source.replaceAll(
      "not-has-data-[slot=description]:rounded-full not-has-data-[slot=title]:rounded-full ",
      "",
    );
    source = source.replace(
      'import { IconPlaceholder } from "@/registry/icons/icon-placeholder";',
      'import { Check } from "lucide-react";',
    );
    source = source.replace(/<IconPlaceholder[\s\S]*?className="size-4"\s*\/>/, '<Check className="size-4" />');
    source = source.replace(
      /^([ \t]*)stateRef\.current\.steps\.(set|delete)\(/gm,
      (_match, indent, method) =>
        `${indent}stateRef.current.steps = new Map(stateRef.current.steps);\n${indent}stateRef.current.steps.${method}(`,
    );
    source = source.replace("[itemValue, completed, disabled]", "[itemValue, store]");
  }
  if (name === "sortable") {
    // KeyboardSensor prevents Space itself; this is not a cancelled drag.
    source = source.replaceAll("      if (event.activatorEvent.defaultPrevented) return;\n\n", "");
  }
  if (name === "combobox") {
    source = source.replace(
      'import { IconPlaceholder } from "@/registry/icons/icon-placeholder";',
      'import { Check, ChevronDown, X } from "lucide-react";',
    );
    source = source.replace(/<IconPlaceholder[\s\S]*?\/>/g, (tag) => {
      const icon = tag.match(/lucide="([^"]+)"/)?.[1];
      if (!["Check", "ChevronDown", "X"].includes(icon)) throw new Error(`Unknown icon ${icon}`);
      return `<${icon} className="size-4" />`;
    });
    const styles = {
      "cn-combobox-label": "text-sm font-medium",
      "cn-combobox-anchor":
        "flex min-w-0 items-center rounded-md border border-input bg-control shadow-xs focus-within:ring-2 focus-within:ring-ring/50 data-disabled:opacity-60",
      "cn-combobox-input":
        "h-9 w-full min-w-0 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed",
      "cn-combobox-trigger":
        "focus-windows flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-control-hover disabled:cursor-not-allowed",
      "cn-combobox-content cn-menu-target cn-menu-translucent":
        "windows-flyout z-[60] max-w-[calc(100dvw-2rem)] max-h-[min(20rem,var(--dice-available-height))] w-[var(--dice-anchor-width)] min-w-48 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg",
      "cn-combobox-empty": "px-3 py-5 text-center text-sm text-muted-foreground",
      "cn-combobox-group": "min-w-0",
      "cn-combobox-group-label": "px-2 py-1 text-xs text-muted-foreground",
      "cn-combobox-item":
        "relative flex min-h-9 cursor-default items-center rounded-sm py-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
      "cn-combobox-item-2": "absolute flex size-4 items-center justify-center",
    };
    for (const [key, value] of Object.entries(styles).sort((a, b) => b[0].length - a[0].length))
      source = source.replaceAll(key, value);
  }
  if (name === "action-bar") {
    source = source.replaceAll("@/registry/bases/base/ui/button", "@/components/ui/button");
    source = source.replace("  open?: boolean;", "  inline?: boolean;\n  open?: boolean;");
    source = source.replace("    open = false,", "    inline = false,\n    open = false,");
    source = source.replace(
      'if (event.key === "Escape") {',
      'if (event.key === "Escape" && rootRef.current?.contains(event.target as Node)) {',
    );
    source = source.replace(
      '"cn-action-bar",',
      'inline ? "sticky bottom-2 z-10 rounded-md border bg-card text-card-foreground shadow-sm" : "fixed z-50 rounded-md border bg-popover text-popover-foreground shadow-lg",',
    );
    source = source.replace("          [side]:", "          ...(!inline && {\n          [side]:");
    source = source.replace("          ...style,", "          }),\n          ...style,");
    source = source.replace(
      "if (!portalContainer || !open) return null;",
      "if (!open || (!inline && !portalContainer)) return null;",
    );
    source = source.replace(
      "{ReactDOM.createPortal(element, portalContainer)}",
      "{inline ? element : ReactDOM.createPortal(element, portalContainer!)}",
    );
    source = source
      .replaceAll("cn-action-bar-selection", "text-sm tabular-nums")
      .replaceAll("cn-action-bar-group", "flex min-w-0 flex-wrap gap-2");
  }
  await writeFile(new URL(`${name}.tsx`, target), source);
  sources.push({
    name,
    url: registry.source ?? `https://diceui.com/r/${name}.json`,
    sha256: createHash("sha256")
      .update(await readFile(snapshot))
      .digest("hex"),
  });
}
await writeFile(
  new URL("direction.tsx", target),
  'export { useDirection } from "@base-ui/react/direction-provider";\n',
);
sources.push({
  name: "data-table",
  url: "https://diceui.com/r/data-table.json",
  sha256: createHash("sha256")
    .update(await readFile(new URL("upstream/data-table.snapshot.json", target)))
    .digest("hex"),
});
await writeFile(
  new URL("upstream/manifest.json", target),
  JSON.stringify({ retrieved: "2026-10-20", sources }, null, 2),
);
