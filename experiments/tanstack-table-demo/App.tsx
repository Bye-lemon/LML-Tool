import { useEffect, useState } from "react";

import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnVisibilityState,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Moon,
  Search,
  Sun,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import "./styles.css";

import { data, type Asset } from "./model-data";
const features = tableFeatures({
  columnFilteringFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns,
  sortFns,
});
const labels: Record<string, string> = {
  name: "模型名称",
  family: "类型",
  status: "缓存状态",
  size: "模型大小",
  updated: "更新时间",
};
const columns: ColumnDef<typeof features, Asset>[] = [
  {
    accessorKey: "name",
    header: labels.name,
    enableHiding: false,
    cell: (info) => <span className="font-medium">{info.getValue<string>()}</span>,
  },
  { accessorKey: "family", header: labels.family },
  {
    accessorKey: "status",
    header: labels.status,
    filterFn: "equalsString",
    cell: (info) => (
      <span className={`asset-status ${info.getValue() === "已缓存" ? "cached" : ""}`}>
        <i />
        {info.getValue<string>()}
      </span>
    ),
  },
  {
    accessorKey: "size",
    header: labels.size,
    cell: (info) => <span className="tabular-nums">{info.getValue<number>().toFixed(2)} GB</span>,
  },
  { accessorKey: "updated", header: labels.updated },
];
const storageKey = "lml-table-demo-columns-v1";
function readColumns(): ColumnVisibilityState {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).filter(
          ([key, visible]) => key !== "name" && key in labels && typeof visible === "boolean",
        ),
      );
    }
  } catch {
    /* ignore invalid saved preferences */
  }
  return {};
}

export function TableDemo() {
  const [dark, setDark] = useState(false);
  const [visibility, setVisibility] = useState(readColumns);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(visibility));
      setSaveError("");
    } catch {
      setSaveError("列设置未能保存；刷新后将恢复默认。");
    }
  }, [visibility]);
  const table = useTable(
    {
      features,
      columns,
      data,
      getRowId: (row) => row.id,
      state: { columnVisibility: visibility },
      onColumnVisibilityChange: setVisibility,
      initialState: { pagination: { pageIndex: 0, pageSize: 8 } },
    },
    (state) => state,
  );
  const search = String(table.getColumn("name")?.getFilterValue() ?? "");
  const status = String(table.getColumn("status")?.getFilterValue() ?? "");
  const filtered = table.getFilteredRowModel().rows.length;
  const selected = table.getSelectedRowModel().rows.length;
  const visibleSelected = table.getFilteredSelectedRowModel().rows.length;
  return (
    <PageShell className="demo-shell">
      <ToolPageHead
        title="模型仓库"
        className="demo-head"
        underline={false}
        actions={
          <Button variant="ghost" size="icon" tooltip={dark ? "切换浅色" : "切换深色"} onClick={() => setDark(!dark)}>
            {dark ? <Sun /> : <Moon />}
          </Button>
        }
      />
      <section className="table-panel">
        <div className="table-title">
          <h2>
            全部模型 <span className="text-muted-foreground ml-2 font-normal">{data.length}</span>
          </h2>
          <span className="text-muted-foreground text-xs">
            缓存 {data.filter((row) => row.status === "已缓存").length} 项
          </span>
        </div>
        <div className="table-toolbar">
          <div className="search-field relative">
            <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
            <Input
              aria-label="搜索模型"
              placeholder="搜索模型名称"
              className="pl-9"
              value={search}
              onChange={(event) => table.getColumn("name")?.setFilterValue(event.target.value)}
            />
          </div>
          <select
            aria-label="筛选缓存状态"
            className="native-select"
            value={status}
            onChange={(event) => table.getColumn("status")?.setFilterValue(event.target.value)}
          >
            <option value="">全部状态</option>
            <option>已缓存</option>
            <option>未缓存</option>
          </select>
          {(search || status) && (
            <Button variant="ghost" size="sm" onClick={() => table.resetColumnFilters()}>
              <X />
              清除筛选
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="columns-button">
                <Columns3 />
                显示列
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {table.getAllLeafColumns().map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  disabled={!column.getCanHide()}
                  checked={column.getIsVisible()}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) => column.toggleVisibility(checked)}
                >
                  {labels[column.id]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {saveError && (
          <p role="alert" className="text-destructive px-4 pb-2 text-sm">
            {saveError}
          </p>
        )}
        <div className="table-scroll" tabIndex={0} role="region" aria-label="模型列表，可横向滚动">
          <table>
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  <th className="select-cell">
                    <Checkbox
                      aria-label="选择当前页全部模型"
                      checked={
                        table.getIsAllPageRowsSelected() ||
                        (table.getIsSomePageRowsSelected() ? "indeterminate" : false)
                      }
                      onCheckedChange={(checked) => table.toggleAllPageRowsSelected(Boolean(checked))}
                    />
                  </th>
                  {group.headers.map((header) => (
                    <th
                      key={header.id}
                      aria-sort={
                        header.column.getIsSorted() === "asc"
                          ? "ascending"
                          : header.column.getIsSorted() === "desc"
                            ? "descending"
                            : "none"
                      }
                    >
                      <button type="button" className="sort-button" onClick={header.column.getToggleSortingHandler()}>
                        <table.FlexRender header={header} />
                        {header.column.getIsSorted() === "asc" ? (
                          <ArrowUp />
                        ) : header.column.getIsSorted() === "desc" ? (
                          <ArrowDown />
                        ) : (
                          <ArrowUpDown className="sort-idle" />
                        )}
                      </button>
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} data-selected={row.getIsSelected()}>
                  <td className="select-cell">
                    <Checkbox
                      aria-label={`选择 ${row.original.name}`}
                      checked={row.getIsSelected()}
                      onCheckedChange={(checked) => row.toggleSelected(Boolean(checked))}
                    />
                  </td>
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id}>
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              ))}
              {filtered === 0 && (
                <tr>
                  <td colSpan={table.getVisibleLeafColumns().length + 1} className="empty-state">
                    <Search className="text-muted-foreground mx-auto mb-3 size-6" />
                    没有匹配的模型
                    <Button variant="link" onClick={() => table.resetColumnFilters()}>
                      清除筛选
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="table-footer">
          <div role="status" className="text-muted-foreground text-sm">
            {selected > 0 ? (
              <>
                <span className="text-foreground">已选 {selected} 项</span>
                {selected !== visibleSelected && ` · 筛选内 ${visibleSelected} 项`}
                <Button variant="link" size="sm" onClick={() => table.resetRowSelection()}>
                  取消选择
                </Button>
              </>
            ) : (
              <>共 {filtered} 项</>
            )}
          </div>
          <div className="pagination">
            <label className="text-muted-foreground flex items-center gap-2 text-sm">
              每页
              <select
                aria-label="每页数量"
                value={table.state.pagination.pageSize}
                onChange={(event) => table.setPageSize(Number(event.target.value))}
                className="native-select"
              >
                <option value="8">8</option>
                <option value="12">12</option>
              </select>
            </label>
            <span className="text-sm tabular-nums">
              第 {table.state.pagination.pageIndex + 1} / {Math.max(1, table.getPageCount())} 页
            </span>
            <Button
              variant="outline"
              size="icon"
              tooltip="上一页"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon"
              tooltip="下一页"
              disabled={!table.getCanNextPage()}
              onClick={() => table.nextPage()}
            >
              <ChevronRight />
            </Button>
          </div>
        </footer>
      </section>
    </PageShell>
  );
}
