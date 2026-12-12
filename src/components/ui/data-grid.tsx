import {
  Fragment,
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type CSSProperties,
  type RefObject,
  type ReactNode,
  type HTMLAttributes,
  type ComponentProps,
} from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "@/components/ui/fluent-icons";
import {
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createSortedRowModel,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ReactTable,
  type RowData,
} from "@tanstack/react-table";
import { cn } from "@/lib/utils";
import { useVirtualizerSnapshot } from "@/hooks/useVirtualizerSnapshot";
import { Button } from "./button";
import {
  DataGridRow,
  DataGridHeader,
  DataGridHead,
  DataGridCell,
  DataGridBody,
  DataGridTable,
} from "./data-grid-primitives";

/** Cell renderers own their semantic th/td and existing business controls. */
export interface DataGridColumn<T extends object> {
  id: string;
  header?: ReactNode;
  value?: (item: T) => string | number | undefined;
  sortable?: boolean;
  numeric?: boolean;
  size?: number;
  minSize?: number;
  pin?: "start" | "end";
  cell: (item: T, index: number) => ReactNode;
}

export interface DataGridProps<T extends object> extends Omit<HTMLAttributes<HTMLTableElement>, "children"> {
  data: readonly T[];
  columns: DataGridColumn<T>[];
  getRowId: (item: T, index: number) => string;
  header?: ReactNode;
  afterRows?: ReactNode;
  beforeRows?: ReactNode;
  renderRow?: (item: T, index: number, cells: ReactNode) => ReactNode;
  bodyProps?: HTMLAttributes<HTMLTableSectionElement>;
  unwrapped?: boolean;
  resizable?: boolean;
  virtualize?: boolean;
  scrollRef?: RefObject<HTMLDivElement | null>;
  rowHeight?: number;
}

/** 列的排序、固定、缩放、显隐、行选择与分页由这一份特性包统一注册；过滤仍归页面所有。 */
const features = tableFeatures({
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic, text: sortFn_text },
});

type DataGridFeatures = typeof features;

interface DataGridTableLayoutProps<TData extends RowData> extends ComponentProps<"table"> {
  table: ReactTable<DataGridFeatures, TData, unknown>;
  unwrapped?: boolean;
}

/**
 * 把表格状态订阅留在渲染边界内：列定义每次渲染都产生新对象，React Compiler 不能为它缓存身份。
 */
function DataGridTableLayout<TData extends RowData>({
  table,
  children,
  className,
  unwrapped,
  ...props
}: DataGridTableLayoutProps<TData>) {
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

/**
 * Fluent application rendering adapter for TanStack Table v9.
 * 业务列单元格与虚拟行仍由页面持有，状态订阅留在渲染边界内以配合 React Compiler。
 */
export function DataGrid<T extends object>({
  data,
  columns,
  getRowId,
  header,
  afterRows,
  beforeRows,
  renderRow,
  bodyProps,
  className,
  unwrapped = false,
  resizable = false,
  virtualize = false,
  scrollRef,
  rowHeight = 56,
  ...props
}: DataGridProps<T>) {
  const definitions: ColumnDef<typeof features, T>[] = columns.map((column) => ({
    id: column.id,
    header: () => column.header,
    accessorFn: column.value,
    enableSorting: column.sortable ?? false,
    sortFn: column.numeric ? "basic" : "text",
    size: column.size ?? 150,
    minSize: column.minSize ?? 72,
    maxSize: 1000,
  }));
  // Default v9 subscription returns a fresh wrapper for every registered state
  // slice. Read values from that wrapper; do not cache mutable row/column reads.
  const table = useTable<typeof features, T>({
    features,
    data,
    columns: definitions,
    getRowId,
    manualSorting: !columns.some((column) => column.sortable),
    columnResizeMode: "onChange",
    manualPagination: true,
  });
  const rows = table.getRowModel().rows;
  const virtual = useVirtualizerSnapshot({
    count: rows.length,
    getScrollElement: () => scrollRef?.current ?? null,
    estimateSize: () => rowHeight,
    overscan: 8,
    enabled: virtualize,
    getItemKey: (index) => rows[index].id,
  });
  const visibleRows = virtualize ? virtual.virtualItems.map((item) => rows[item.index]) : rows;
  const paddingTop = virtualize && virtual.virtualItems.length ? virtual.virtualItems[0].start : 0;
  const paddingBottom =
    virtualize && virtual.virtualItems.length
      ? virtual.totalSize - virtual.virtualItems[virtual.virtualItems.length - 1].end
      : 0;
  const sizing = table.state.columnSizing;
  const widths = columns.map((column) => sizing[column.id] ?? column.size ?? 150);
  const sized = resizable || columns.some((column) => column.pin);
  const cellStyle = (index: number): CSSProperties => {
    const pin = columns[index].pin;
    if (!pin) return {};
    const offset = widths.reduce(
      (sum, width, i) => sum + (columns[i].pin === pin && (pin === "start" ? i < index : i > index) ? width : 0),
      0,
    );
    return { position: "sticky", [pin === "start" ? "insetInlineStart" : "insetInlineEnd"]: offset, zIndex: 1 };
  };
  return (
    <DataGridTableLayout
      table={table}
      unwrapped={unwrapped}
      {...props}
      className={cn(sized && "table-fixed", className)}
      style={{ ...props.style, ...(sized ? { minWidth: widths.reduce((a, b) => a + b, 0) } : {}) }}
    >
      {sized && (
        <colgroup>
          {columns.map((column, index) => (
            <col key={column.id} style={{ width: widths[index] }} />
          ))}
        </colgroup>
      )}
      {header ?? (
        <DataGridHeader className="fluent-toolbar sticky top-0 z-10">
          {table.getHeaderGroups().map((group) => (
            <DataGridRow key={group.id}>
              {group.headers.map((item, index) => {
                const column = columns[index];
                const sorted = table.state.sorting.find((sort) => sort.id === column.id);
                const Icon = sorted ? (sorted.desc ? ArrowDown : ArrowUp) : ArrowUpDown;
                return (
                  <DataGridHead
                    key={item.id}
                    scope="col"
                    aria-label={typeof column.header === "string" ? column.header : undefined}
                    className={cn("relative", column.pin && "bg-background")}
                    style={cellStyle(index)}
                    aria-sort={
                      column.sortable ? (sorted ? (sorted.desc ? "descending" : "ascending") : "none") : undefined
                    }
                  >
                    {column.sortable ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="bare"
                        className="inline-flex items-center gap-1 py-2 pr-3"
                        onClick={() => item.column.toggleSorting()}
                      >
                        {column.header}
                        <Icon className="size-3" />
                      </Button>
                    ) : (
                      column.header
                    )}
                    {resizable && (
                      <div
                        role="slider"
                        aria-label={`调整${typeof column.header === "string" ? column.header : column.id}列宽`}
                        aria-orientation="horizontal"
                        aria-valuenow={Math.round(widths[index])}
                        aria-valuemin={column.minSize ?? 72}
                        aria-valuemax={1000}
                        tabIndex={0}
                        className="focus-windows hover:bg-primary/20 focus-visible:bg-primary/20 absolute inset-y-1 right-0 w-2 cursor-col-resize touch-none rounded"
                        onMouseDown={item.getResizeHandler()}
                        onTouchStart={item.getResizeHandler()}
                        onDoubleClick={() => item.column.resetSize()}
                        onKeyDown={(event) => {
                          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
                            return;
                          event.preventDefault();
                          const next =
                            event.key === "Home"
                              ? (column.minSize ?? 72)
                              : event.key === "End"
                                ? 1000
                                : widths[index] + (["ArrowRight", "ArrowUp"].includes(event.key) ? 16 : -16);
                          table.setColumnSizing((old) => ({
                            ...old,
                            [column.id]: Math.min(1000, Math.max(column.minSize ?? 72, next)),
                          }));
                        }}
                      />
                    )}
                  </DataGridHead>
                );
              })}
            </DataGridRow>
          ))}
        </DataGridHeader>
      )}
      <DataGridBody {...bodyProps}>
        {beforeRows}
        {paddingTop > 0 && (
          <DataGridRow aria-hidden="true">
            <DataGridCell colSpan={columns.length} className="border-0 p-0" style={{ height: paddingTop }} />
          </DataGridRow>
        )}
        {visibleRows.map((row) => {
          const cells = row.getVisibleCells().map((cell, index) => {
            const content = columns[index].cell(row.original, row.index);
            return (
              <Fragment key={cell.id}>
                {columns[index].pin ? <PinnedCell content={content} style={cellStyle(index)} /> : content}
              </Fragment>
            );
          });
          return (
            <Fragment key={row.id}>
              {renderRow ? renderRow(row.original, row.index, cells) : <DataGridRow>{cells}</DataGridRow>}
            </Fragment>
          );
        })}
        {paddingBottom > 0 && (
          <DataGridRow aria-hidden="true">
            <DataGridCell colSpan={columns.length} className="border-0 p-0" style={{ height: paddingBottom }} />
          </DataGridRow>
        )}
        {afterRows}
      </DataGridBody>
    </DataGridTableLayout>
  );
}

function PinnedCell({ content, style }: { content: ReactNode; style: CSSProperties }) {
  if (!isValidElement(content))
    return (
      <DataGridCell className="bg-background" style={style}>
        {content}
      </DataGridCell>
    );
  const element = content as ReactElement<{ style?: CSSProperties; className?: string }>;
  return cloneElement(element, {
    className: cn(element.props.className, "bg-background"),
    style: { ...element.props.style, ...style },
  });
}

/** Prepared report rows preserve semantic cells, spans, and business controls. */
export interface DataGridRecord {
  id: string;
  cells: ReactNode[];
  renderRow?: (cells: ReactNode) => ReactNode;
}

export interface DataGridRecordsProps extends Omit<
  DataGridProps<DataGridRecord>,
  "data" | "columns" | "getRowId" | "renderRow"
> {
  records?: DataGridRecord[];
}

/** Reports retain source-owned sorting, filtering and pagination. */
export function DataGridRecords({ records = [], ...props }: DataGridRecordsProps) {
  const normalized = records.map((row) => ({ ...row, cells: Children.toArray(row.cells) }));
  const count = normalized.reduce((max, row) => Math.max(max, row.cells.length), 0);
  const columns: DataGridColumn<DataGridRecord>[] = Array.from({ length: count }, (_, index) => ({
    id: `column-${index}`,
    cell: (row) => row.cells[index],
  }));
  return (
    <DataGrid
      {...props}
      data={normalized}
      header={props.header ?? false}
      columns={columns}
      getRowId={(row) => row.id}
      renderRow={(row, _index, cells) => (row.renderRow ? row.renderRow(cells) : <DataGridRow>{cells}</DataGridRow>)}
    />
  );
}

export * from "./data-grid-primitives";
