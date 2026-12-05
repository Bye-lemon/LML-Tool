import * as React from "react";
import { definePrimitive } from "@ui-sdk/core";
import { createParts } from "@ui-sdk/react/primitive";
import { cn } from "@/lib/utils";

export interface TableAgentItem {
  value: string;
  label: string;
}

interface TableAgentOptions {
  label: string;
  value?: string | null;
  items?: TableAgentItem[];
  onValueChange?: (value: string) => void;
}

const tableAgent = definePrimitive({
  name: "table-agent",
  options: { label: "string", value: "string", items: "value", onValueChange: "callback" },
  state: (options: TableAgentOptions) => ({
    label: options.label,
    value: options.value ?? null,
    items: options.items ?? [],
  }),
  sync: (options: TableAgentOptions) => ({
    label: options.label,
    value: options.value ?? null,
    items: options.items ?? [],
  }),
  api: (context) => ({
    setValue: (next: string) => {
      context.store.set({ value: next });
      context.options().onValueChange?.(next);
    },
    items: () => context.store.get().items,
  }),
  slots: (slot) => ({
    root: slot({
      attrs: (state) => ({ role: "group", "aria-label": state.label }),
    }),
  }),
  agent: { actions: ["setValue"], closed: true, items: (api) => api.items() },
});

const { Root: TableAgentRoot } = createParts(tableAgent, { root: "div" });

/** A table-level semantic surface for agents; the visible table stays the app table. */
export function TableAgent({
  label,
  value,
  items,
  onValueChange,
  className,
  children,
}: TableAgentOptions & { className?: string; children: React.ReactNode }) {
  return (
    <TableAgentRoot
      label={label}
      value={value ?? undefined}
      items={items}
      onValueChange={onValueChange}
      className={cn("contents", className)}
    >
      {children}
    </TableAgentRoot>
  );
}
