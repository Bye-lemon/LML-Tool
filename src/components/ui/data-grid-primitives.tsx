/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Named table scroll regions need focus for keyboard scrolling. */
import * as React from "react";
import { cn } from "@/lib/utils";

const DataGridTable = React.forwardRef<
  HTMLTableElement,
  React.HTMLAttributes<HTMLTableElement> & { unwrapped?: boolean }
>(({ className, unwrapped = false, ...props }, ref) => {
  const table = (
    <table
      data-slot="data-grid-table"
      ref={ref}
      className={cn("w-full caption-bottom text-sm", className)}
      {...props}
    />
  );
  return unwrapped ? table : <div className="relative w-full overflow-auto">{table}</div>;
});
DataGridTable.displayName = "DataGridTable";

interface TableScrollRegionProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "role" | "aria-label" | "tabIndex"
> {
  label: string;
  axis?: "horizontal" | "both";
  focusable?: boolean;
}

const DataGridScrollRegion = React.forwardRef<HTMLDivElement, TableScrollRegionProps>(
  ({ label, axis = "both", focusable = true, className, children, ...props }, ref) => (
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
  ),
);
DataGridScrollRegion.displayName = "DataGridScrollRegion";

const DataGridHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <thead
      data-slot="data-grid-table-header"
      ref={ref}
      className={cn("bg-muted/50 [&_tr]:border-b", className)}
      {...props}
    />
  ),
);
DataGridHeader.displayName = "DataGridHeader";

const DataGridBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tbody
      data-slot="data-grid-table-body"
      ref={ref}
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  ),
);
DataGridBody.displayName = "DataGridBody";

const DataGridRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr
      ref={ref}
      className={cn(
        "hover:bg-control-hover border-b transition-colors data-[state=selected]:bg-[var(--selected)]",
        className,
      )}
      {...props}
    />
  ),
);
DataGridRow.displayName = "DataGridRow";

const DataGridHead = React.forwardRef<HTMLTableCellElement, React.ThHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <th
      ref={ref}
      className={cn(
        "text-muted-foreground h-10 px-2 text-left align-middle font-medium [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  ),
);
DataGridHead.displayName = "DataGridHead";

const DataGridCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <td
      data-slot="data-grid-table-cell"
      ref={ref}
      className={cn("p-2 align-middle [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  ),
);
DataGridCell.displayName = "DataGridCell";

const DataGridCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(
  ({ className, ...props }, ref) => (
    <caption ref={ref} className={cn("text-muted-foreground mt-4 text-sm", className)} {...props} />
  ),
);
DataGridCaption.displayName = "DataGridCaption";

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
