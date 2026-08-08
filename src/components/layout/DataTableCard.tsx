import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { FadeIn } from "@/components/layout/motion";
import { staggerStyle } from "@/lib/motion-tokens";

import { Label } from "@/components/ui/label";

import { TableCell, TableHead, TableRow } from "@/components/ui/table";

import { cn } from "@/lib/utils";

export type DataTableRowVariant = "default" | "warning" | "critical";

/** Shared layout tokens — PortsPage is the reference implementation. */

export const dataTableLayout = {
  cardPaddingX: "px-5",

  cardPaddingY: "py-4",

  toolbar: "mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3",

  filterField: "min-w-[12rem] flex-1 space-y-1.5",

  segmentedFilter: "ml-auto shrink-0 space-y-1.5",

  tableShell: "overflow-x-auto",

  headerRow: "border-border/50 bg-muted/20 hover:bg-muted/20",

  head: "h-10 px-5 text-center text-xs font-medium whitespace-nowrap text-muted-foreground",

  headLeft: "text-left",

  headRight: "text-right",

  row: "border-border/40 transition-colors hover:bg-muted/30",

  cell: "px-5 py-2.5 align-middle text-center text-sm",

  cellLeft: "text-left",

  cellRight: "text-right",

  cellCompact: "px-5 py-2 align-middle text-center text-sm",

  emptyState: "mx-5 my-8",
} as const;

/** Row highlight variants aligned with PortsPage (warning / critical tint). */

export function dataTableRowClassName(
  variant: DataTableRowVariant = "default",

  className?: string,
) {
  return cn(
    variant === "critical" && "bg-destructive/5 hover:bg-destructive/10",

    variant === "warning" && "bg-warning/5 hover:bg-warning/10",

    className,
  );
}

export interface DataTableCardProps {
  title?: ReactNode;

  description?: ReactNode;

  headerActions?: ReactNode;

  /** Filter toolbar: search, segmented tabs, etc. */

  toolbar?: ReactNode;

  footer?: ReactNode;

  children: ReactNode;

  className?: string;

  contentClassName?: string;

  /** Table content flush to card edges (no inner padding on card body). */

  flush?: boolean;
}

export function DataTableCard({
  title,

  description,

  headerActions,

  toolbar,

  footer,

  children,

  className,

  contentClassName,

  flush = false,
}: DataTableCardProps) {
  const hasHeader = Boolean(title || headerActions);

  return (
    <Card className={cn("data-table-card overflow-hidden", className)}>
      {hasHeader ? (
        <div
          className={cn(
            "border-border/50 bg-muted/10 flex flex-row flex-wrap items-center justify-between gap-3 border-b",

            dataTableLayout.cardPaddingX,

            "py-3",
          )}
        >
          <div className="min-w-0">
            {title ? <h3 className="text-base leading-tight font-semibold">{title}</h3> : null}

            {description ? <p className="text-muted-foreground mt-1 text-sm">{description}</p> : null}
          </div>

          {headerActions ? <div className="flex flex-wrap items-center gap-2">{headerActions}</div> : null}
        </div>
      ) : null}

      <CardContent
        className={cn(
          flush ? "p-0 pt-0" : cn(dataTableLayout.cardPaddingX, dataTableLayout.cardPaddingY),

          !hasHeader && !toolbar && !flush && "pt-5",

          toolbar && flush && "pt-5",

          contentClassName,
        )}
      >
        {toolbar ? (
          <FadeIn>
            <div className={cn(dataTableLayout.toolbar, flush && dataTableLayout.cardPaddingX, flush && "pt-0")}>
              {toolbar}
            </div>
          </FadeIn>
        ) : null}

        {children}
      </CardContent>

      {footer ? (
        <div
          className={cn(
            "text-muted-foreground border-border/50 border-t text-sm",

            dataTableLayout.cardPaddingX,

            "py-3",
          )}
        >
          {footer}
        </div>
      ) : null}
    </Card>
  );
}

export function DataTableFilterField({
  label,

  htmlFor,

  children,

  className,
}: {
  label: string;

  htmlFor?: string;

  children: ReactNode;

  className?: string;
}) {
  return (
    <div className={cn(dataTableLayout.filterField, className)}>
      <Label htmlFor={htmlFor}>{label}</Label>

      {children}
    </div>
  );
}

export function DataTableSegmentedFilter({
  label,

  children,

  className,
}: {
  label: string;

  children: ReactNode;

  className?: string;
}) {
  return (
    <div className={cn(dataTableLayout.segmentedFilter, className)}>
      <Label>{label}</Label>

      {children}
    </div>
  );
}

export function DataTableShell({
  children,

  className,
}: {
  children: ReactNode;

  className?: string;
}) {
  return <div className={cn(dataTableLayout.tableShell, className)}>{children}</div>;
}

export function DataTableHeaderRow({ children, className }: { children: ReactNode; className?: string }) {
  return <TableRow className={cn(dataTableLayout.headerRow, className)}>{children}</TableRow>;
}

export function DataTableRow({
  children,

  className,

  variant = "default",

  staggerIndex,
}: {
  children: ReactNode;

  className?: string;

  variant?: DataTableRowVariant;

  /** Light row entrance stagger on first render (30ms × index) */
  staggerIndex?: number;
}) {
  return (
    <TableRow
      className={cn(
        dataTableLayout.row,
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

export function DataTableHead({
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
        dataTableLayout.head,

        align === "left" && dataTableLayout.headLeft,

        align === "right" && dataTableLayout.headRight,

        className,
      )}
    >
      {children}
    </TableHead>
  );
}

export function DataTableCell({
  children,

  className,

  align = "center",

  compact,
}: {
  children: ReactNode;

  className?: string;

  align?: "left" | "center" | "right";

  compact?: boolean;
}) {
  return (
    <TableCell
      className={cn(
        compact ? dataTableLayout.cellCompact : dataTableLayout.cell,

        align === "left" && dataTableLayout.cellLeft,

        align === "right" && dataTableLayout.cellRight,

        className,
      )}
    >
      {children}
    </TableCell>
  );
}
