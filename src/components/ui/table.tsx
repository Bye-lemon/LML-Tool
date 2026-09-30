/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Named table scroll regions need focus for keyboard scrolling. */
import * as React from "react";
import { cn } from "@/lib/utils";

const Table = React.forwardRef<HTMLTableElement, React.HTMLAttributes<HTMLTableElement> & { unwrapped?: boolean }>(
  ({ className, unwrapped = false, ...props }, ref) => {
    const table = <table ref={ref} className={cn("w-full caption-bottom text-sm", className)} {...props} />;
    return unwrapped ? table : <div className="relative w-full overflow-auto">{table}</div>;
  },
);
Table.displayName = "Table";

interface TableScrollRegionProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "role" | "aria-label" | "tabIndex"
> {
  label: string;
  axis?: "horizontal" | "both";
  focusable?: boolean;
}

const TableScrollRegion = React.forwardRef<HTMLDivElement, TableScrollRegionProps>(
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
TableScrollRegion.displayName = "TableScrollRegion";

const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <thead ref={ref} className={cn("bg-muted/50 [&_tr]:border-b", className)} {...props} />
  ),
);
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
  ),
);
TableBody.displayName = "TableBody";

const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(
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
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<HTMLTableCellElement, React.ThHTMLAttributes<HTMLTableCellElement>>(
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
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <td ref={ref} className={cn("p-2 align-middle [&:has([role=checkbox])]:pr-0", className)} {...props} />
  ),
);
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(
  ({ className, ...props }, ref) => (
    <caption ref={ref} className={cn("text-muted-foreground mt-4 text-sm", className)} {...props} />
  ),
);
TableCaption.displayName = "TableCaption";

function TableColumns({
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
    <TableHeader className={className}>
      <TableRow className={rowClassName}>
        {labels.map((label, index) => (
          <TableHead key={index} scope="col" className={headClassName}>
            {label}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

export { Table, TableScrollRegion, TableHeader, TableColumns, TableBody, TableRow, TableHead, TableCell, TableCaption };
