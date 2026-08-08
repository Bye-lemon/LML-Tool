import type { ReactNode } from "react";

import { dataTableLayout, dataTableRowClassName, type DataTableRowVariant } from "@/components/layout/DataTableCard";

import { staggerStyle } from "@/lib/motion-tokens";

import { cn } from "@/lib/utils";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** @deprecated Use dataTableLayout from DataTableCard — kept for existing imports. */

export const toolchainTable = {
  table: "table-fixed w-full",

  headerRow: dataTableLayout.headerRow,

  head: dataTableLayout.head,

  row: dataTableLayout.row,

  cell: dataTableLayout.cell,

  cellCompact: dataTableLayout.cellCompact,

  indexCell: cn(dataTableLayout.cell, "font-mono text-xs tabular-nums text-muted-foreground"),

  actionsCell: cn(dataTableLayout.cell, dataTableLayout.cellRight),
} as const;

export function ToolchainPathBox({
  children,

  className,
}: {
  children: ReactNode;

  className?: string;
}) {
  return (
    <div
      className={cn(
        "border-border/50 bg-muted/25 ring-border/15 min-w-0 rounded-md border px-2.5 py-2 ring-1 ring-inset",

        className,
      )}
    >
      {children}
    </div>
  );
}

export function ToolchainTableShell({
  children,

  className,
}: {
  children: ReactNode;

  className?: string;
}) {
  return <div className={cn(dataTableLayout.tableShell, className)}>{children}</div>;
}

export function ToolchainEmptyState({ message }: { message: string }) {
  return (
    <div className="border-border/40 flex flex-col items-center justify-center border-t px-5 py-10 text-center">
      <p className="text-muted-foreground text-sm">{message}</p>
    </div>
  );
}

export function ToolchainTable({
  children,

  className,

  scrollX = true,
}: {
  children: ReactNode;

  className?: string;

  scrollX?: boolean;
}) {
  return (
    <ToolchainTableShell className={scrollX ? undefined : "overflow-x-hidden"}>
      <Table className={cn(toolchainTable.table, className)}>{children}</Table>
    </ToolchainTableShell>
  );
}

export function ToolchainTableHeaderRow({ children }: { children: ReactNode }) {
  return <TableRow className={toolchainTable.headerRow}>{children}</TableRow>;
}

export function ToolchainTableHead({
  children,

  className,

  align = "center",
}: {
  children: ReactNode;

  className?: string;

  align?: "left" | "center" | "right";
}) {
  return (
    <TableHead
      className={cn(
        toolchainTable.head,

        align === "left" && dataTableLayout.headLeft,

        align === "right" && dataTableLayout.headRight,

        className,
      )}
    >
      {children}
    </TableHead>
  );
}

export function ToolchainTableRow({
  children,

  className,

  variant = "default",

  staggerIndex,
}: {
  children: ReactNode;

  className?: string;

  variant?: DataTableRowVariant;

  staggerIndex?: number;
}) {
  return (
    <TableRow
      className={cn(
        toolchainTable.row,
        dataTableRowClassName(variant),
        staggerIndex !== undefined && "stagger-item animate-fade-in-up motion-reduce:animate-none",
        className,
      )}
      style={staggerIndex !== undefined ? staggerStyle(staggerIndex) : undefined}
    >
      {children}
    </TableRow>
  );
}

export function ToolchainTableCell({
  children,

  className,

  compact,

  align = "center",
}: {
  children: ReactNode;

  className?: string;

  compact?: boolean;

  align?: "left" | "center" | "right";
}) {
  return (
    <TableCell
      className={cn(
        compact ? toolchainTable.cellCompact : toolchainTable.cell,

        align === "left" && dataTableLayout.cellLeft,

        align === "right" && dataTableLayout.cellRight,

        className,
      )}
    >
      {children}
    </TableCell>
  );
}

export { TableBody, TableHeader };
