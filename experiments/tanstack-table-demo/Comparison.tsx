import { useEffect, useState } from "react";
import { useTable, type ColumnDef } from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  Pin,
  RotateCcw,
  Columns3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { data, type Asset } from "./model-data";
import { DataGrid, DataGridContainer, dataGridFeatures, type DataGridFeatures } from "./reui/data-grid";
import { DataGridTable } from "./reui/data-grid-table";
import { DataGridTableVirtual } from "./reui/data-grid-table-virtual";
import "./compare.css";

const largeData: Asset[] = Array.from({ length: 10000 }, (_, i) => ({
  ...data[i % data.length],
  id: `large-${i}`,
  name: `${data[i % data.length].name} · ${String(i + 1).padStart(5, "0")}`,
}));
const titles: Record<string, string> = {
  name: "模型名称",
  family: "类型",
  status: "缓存状态",
  size: "模型大小",
  updated: "更新时间",
};
const columns: ColumnDef<DataGridFeatures, Asset>[] = [
  {
    id: "select",
    size: 46,
    minSize: 46,
    maxSize: 46,
    enableSorting: false,
    enableResizing: false,
    enableHiding: false,
    header: ({ table }) => (
      <Checkbox
        aria-label="选择当前页全部模型"
        checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() ? "indeterminate" : false)}
        onCheckedChange={(v) => table.toggleAllPageRowsSelected(Boolean(v))}
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        aria-label={`选择 ${row.original.name}`}
        checked={row.getIsSelected()}
        onCheckedChange={(v) => row.toggleSelected(Boolean(v))}
      />
    ),
  },
  ...(["name", "family", "status", "size", "updated"] as const).map((id) => ({
    accessorKey: id,
    size: id === "name" ? 270 : id === "updated" ? 145 : 125,
    minSize: id === "name" ? 170 : 90,
    enableHiding: id !== "name",
    header: ({ column }: { column: import("@tanstack/react-table").Column<DataGridFeatures, Asset, unknown> }) => (
      <button className="compare-sort" onClick={() => column.toggleSorting()}>
        {titles[id]}
        {column.getIsSorted() === "asc" ? (
          <ArrowUp />
        ) : column.getIsSorted() === "desc" ? (
          <ArrowDown />
        ) : (
          <ArrowUpDown className="opacity-40" />
        )}
      </button>
    ),
    cell: ({ row }: { row: import("@tanstack/react-table").Row<DataGridFeatures, Asset> }) =>
      id === "status" ? (
        <span className={`asset-status ${row.original.status === "已缓存" ? "cached" : ""}`}>
          <i />
          {row.original.status}
        </span>
      ) : id === "size" ? (
        `${row.original.size.toFixed(2)} GB`
      ) : (
        <span className={id === "name" ? "font-medium" : ""}>{row.original[id]}</span>
      ),
    filterFn: (row: import("@tanstack/react-table").Row<DataGridFeatures, Asset>, _columnId: string, value: string) =>
      id === "status"
        ? row.original.status === value
        : String(row.original[id]).toLowerCase().includes(value.toLowerCase()),
  })),
];

function Panel({
  reui,
  rows,
  search,
  status,
  large,
}: {
  reui: boolean;
  rows: Asset[];
  search: string;
  status: string;
  large: boolean;
}) {
  const [pinned, setPinned] = useState(true);
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: rows,
    getRowId: (r) => r.id,
    manualPagination: reui && large,
    state: {
      columnFilters: [
        ...(search ? [{ id: "name", value: search }] : []),
        ...(status ? [{ id: "status", value: status }] : []),
      ],
      columnVisibility: visibility,
      columnPinning: reui && pinned ? { start: ["select", "name"], end: [] } : { start: [], end: [] },
    },
    onColumnVisibilityChange: setVisibility,
    initialState: { pagination: { pageIndex: 0, pageSize: large ? 50 : 8 } },
    columnResizeMode: "onEnd",
  });
  const filtered = table.getFilteredRowModel().rows.length;
  const selected = table.getSelectedRowModel().rows.length;
  const filteredSelected = table.getFilteredSelectedRowModel().rows.length;
  return (
    <section className="comparison-panel" aria-label={reui ? "ReUI DataGrid" : "TanStack Table"}>
      <div className="comparison-panel-title">
        <div>
          <div className="comparison-kicker">{reui ? "REUI" : "TANSTACK"}</div>
          <h2>{reui ? "DataGrid 组合组件" : "Table 自定义界面"}</h2>
        </div>
        <span className="comparison-tag">{reui ? "列宽 · 固定列 · 虚拟滚动" : "排序 · 筛选 · 分页"}</span>
      </div>
      <div className="comparison-tools">
        <span className="text-muted-foreground text-sm">{filtered.toLocaleString()} 项</span>
        <div className="flex items-center gap-1">
          {reui && (
            <>
              <Button
                variant={pinned ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setPinned(!pinned)}
                tooltip="横向滚动时保留模型名称"
              >
                <Pin className="size-3" />
                {pinned ? "名称已固定" : "固定名称"}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                tooltip="恢复列宽"
                onClick={() => table.resetColumnSizing()}
              >
                <RotateCcw />
              </Button>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm">
                <Columns3 className="size-3" />
                显示列
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {table
                .getAllLeafColumns()
                .filter((c) => c.id !== "select")
                .map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c.id}
                    checked={c.getIsVisible()}
                    disabled={!c.getCanHide()}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(v) => c.toggleVisibility(v)}
                  >
                    {titles[c.id]}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {reui ? (
        <div className="reui-frame">
          <DataGrid
            table={table}
            recordCount={filtered}
            emptyMessage="没有匹配的模型"
            i18n={{ labels: { selectAll: "选择当前页全部模型", selectRow: "选择模型", empty: "没有匹配的模型" } }}
            tableLayout={{
              width: "fixed",
              headerSticky: true,
              columnsResizable: true,
              columnsPinnable: true,
              rowBorder: true,
              headerBackground: true,
            }}
          >
            <DataGridContainer>
              {large ? <DataGridTableVirtual height={440} estimateSize={48} /> : <DataGridTable />}
            </DataGridContainer>
          </DataGrid>
        </div>
      ) : (
        <div className="baseline-frame" role="region" tabIndex={0} aria-label="TanStack 表格滚动区域">
          <table style={{ width: table.getTotalSize() }}>
            <thead>
              {table.getHeaderGroups().map((g) => (
                <tr key={g.id}>
                  {g.headers.map((h) => (
                    <th key={h.id} style={{ width: h.getSize() }}>
                      <table.FlexRender header={h} />
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((r) => (
                <tr key={r.id} data-selected={r.getIsSelected()}>
                  {r.getVisibleCells().map((c) => (
                    <td key={c.id}>
                      <table.FlexRender cell={c} />
                    </td>
                  ))}
                </tr>
              ))}
              {!filtered && (
                <tr>
                  <td colSpan={table.getVisibleLeafColumns().length} className="compare-empty">
                    没有匹配的模型
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <footer className="comparison-footer">
        <span role="status" className="text-muted-foreground text-xs">
          {selected
            ? `已选 ${selected} 项${selected !== filteredSelected ? ` · 筛选内 ${filteredSelected} 项` : ""}`
            : "未选择"}
          {selected > 0 && (
            <Button size="sm" variant="link" onClick={() => table.resetRowSelection()}>
              取消选择
            </Button>
          )}
        </span>
        {reui && large ? (
          <span className="text-muted-foreground text-xs">滚动浏览全部结果</span>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums">
              第 {table.state.pagination.pageIndex + 1} / {Math.max(1, table.getPageCount())} 页
            </span>
            <Button
              size="icon"
              variant="outline"
              className="size-8"
              tooltip="上一页"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              <ChevronLeft />
            </Button>
            <Button
              size="icon"
              variant="outline"
              className="size-8"
              tooltip="下一页"
              disabled={!table.getCanNextPage()}
              onClick={() => table.nextPage()}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </footer>
    </section>
  );
}

export function Comparison() {
  const [dark, setDark] = useState(() => new URLSearchParams(location.search).get("theme") === "dark");
  const [large, setLarge] = useState(() => new URLSearchParams(location.search).get("size") === "10000");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  return (
    <main className="comparison-shell">
      <header className="comparison-header">
        <div>
          <p className="comparison-eyebrow">表格交互对比</p>
          <h1>同一份数据，两种实现</h1>
        </div>
        <Button size="icon" variant="ghost" tooltip={dark ? "切换浅色" : "切换深色"} onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}
        </Button>
      </header>
      <div className="comparison-controls">
        <Input
          aria-label="同时搜索两侧模型"
          placeholder="搜索模型名称"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="两侧缓存状态"
          className="native-select"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">全部状态</option>
          <option>已缓存</option>
          <option>未缓存</option>
        </select>
        <div className="comparison-dataset">
          <Button
            size="sm"
            variant={!large ? "secondary" : "ghost"}
            onClick={() => {
              setLarge(false);
              setSearch("");
              setStatus("");
            }}
          >
            12 项
          </Button>
          <Button
            size="sm"
            variant={large ? "secondary" : "ghost"}
            onClick={() => {
              setLarge(true);
              setSearch("");
              setStatus("");
            }}
          >
            10,000 项
          </Button>
        </div>
        {(search || status) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setStatus("");
            }}
          >
            清除筛选
          </Button>
        )}
      </div>
      <div className="comparison-grid">
        <Panel
          key={`table-${large}`}
          reui={false}
          rows={large ? largeData : data}
          search={search}
          status={status}
          large={large}
        />
        <Panel
          key={`reui-${large}`}
          reui
          rows={large ? largeData : data}
          search={search}
          status={status}
          large={large}
        />
      </div>
      <p className="comparison-hint">两侧独立排序与选择。右侧可拖动表头分隔线调整列宽，横向滚动检查固定名称列。</p>
    </main>
  );
}
