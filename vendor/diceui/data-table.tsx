// Adapted from Dice UI DataTableLayout (MIT). See README.md for source and changes.
import type { ReactTable, RowData } from "@tanstack/react-table";
import type { ComponentProps } from "react";
import { DataGridTable, DataGridBody } from "@/components/ui/data-grid-primitives";
import { cn } from "@/lib/utils";
import type { DataTableFeatures } from "./data-table-features";

interface DataTableLayoutProps<TData extends RowData> extends ComponentProps<"table"> {
  table: ReactTable<DataTableFeatures, TData, unknown>;
  unwrapped?: boolean;
}

// Keep the subscription inside the rendering boundary: column builders retain identity.
export function DataTableLayout<TData extends RowData>({
  table,
  children,
  className,
  unwrapped,
  ...props
}: DataTableLayoutProps<TData>) {
  return (
    <table.Subscribe
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnSizing: state.columnSizing,
        columnVisibility: state.columnVisibility,
      })}
    >
      {() => (
        <DataGridTable unwrapped={unwrapped} className={cn("border-collapse", className)} {...props}>
          {children}
        </DataGridTable>
      )}
    </table.Subscribe>
  );
}

// Application composition slot: preserves complete semantic cells, custom rows and virtual spacers.
export function DataTableBody(props: ComponentProps<"tbody">) {
  return <DataGridBody {...props} />;
}
