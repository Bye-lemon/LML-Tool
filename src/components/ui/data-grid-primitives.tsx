/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Named table scroll regions need focus for keyboard scrolling. */
import * as React from "react";
import { cn } from "@/lib/utils";

function DataGridTable({
  className,
  unwrapped = false,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableElement> & { unwrapped?: boolean; ref?: React.Ref<HTMLTableElement> }) {
  const table = (
    <table
      data-slot="data-grid-table"
      ref={ref}
      className={cn("w-full caption-bottom text-sm", className)}
      {...props}
    />
  );
  return unwrapped ? table : <div className="relative w-full overflow-auto">{table}</div>;
}

interface TableScrollRegionProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "role" | "aria-label" | "tabIndex"
> {
  label: string;
  axis?: "horizontal" | "both";
  focusable?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

function DataGridScrollRegion({
  label,
  axis = "both",
  focusable = true,
  className,
  children,
  ref,
  ...props
}: TableScrollRegionProps) {
  return (
    <div
      {...props}
      ref={ref}
      role="region"
      aria-label={label}
      tabIndex={focusable ? 0 : undefined}
      className={cn("focus-windows max-w-full", axis === "horizontal" ? "overflow-x-auto" : "overflow-auto", className)}
    >
      {children}
    </div>
  );
}

function DataGridHeader({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement> & { ref?: React.Ref<HTMLTableSectionElement> }) {
  return (
    <thead
      data-slot="data-grid-table-header"
      ref={ref}
      className={cn("bg-muted/50 [&_tr]:border-b", className)}
      {...props}
    />
  );
}

function DataGridBody({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement> & { ref?: React.Ref<HTMLTableSectionElement> }) {
  return (
    <tbody
      data-slot="data-grid-table-body"
      ref={ref}
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function DataGridRow({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement> & { ref?: React.Ref<HTMLTableRowElement> }) {
  return (
    <tr
      ref={ref}
      className={cn(
        "hover:bg-control-hover border-b transition-colors data-[state=selected]:bg-[var(--selected)]",
        className,
      )}
      {...props}
    />
  );
}

function DataGridHead({
  className,
  ref,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement> & { ref?: React.Ref<HTMLTableCellElement> }) {
  return (
    <th
      ref={ref}
      className={cn(
        "text-muted-foreground h-10 px-2 text-left align-middle font-medium [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function DataGridCell({
  className,
  ref,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement> & { ref?: React.Ref<HTMLTableCellElement> }) {
  return (
    <td
      data-slot="data-grid-table-cell"
      ref={ref}
      className={cn("p-2 align-middle [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  );
}

function DataGridCaption({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableCaptionElement> & { ref?: React.Ref<HTMLTableCaptionElement> }) {
  return <caption ref={ref} className={cn("text-muted-foreground mt-4 text-sm", className)} {...props} />;
}

function DataGridColumns({
  labels,
  className,
  rowClassName,
  headClassName,
}: {
  labels: readonly React.ReactNode[];
  className?: string;
  rowClassName?: string;
  headClassName?: string;
}) {
  return (
    <DataGridHeader className={className}>
      <DataGridRow className={rowClassName}>
        {labels.map((label, index) => (
          <DataGridHead key={index} scope="col" className={headClassName}>
            {label}
          </DataGridHead>
        ))}
      </DataGridRow>
    </DataGridHeader>
  );
}

export {
  DataGridTable,
  DataGridScrollRegion,
  DataGridHeader,
  DataGridColumns,
  DataGridBody,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridCaption,
};
