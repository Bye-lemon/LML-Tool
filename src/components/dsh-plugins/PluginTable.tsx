import { ArrowUp, Check, Sparkle, TriangleAlert, Minus, CircleDot, CircleSlash } from "@/components/ui/fluent-icons";
import { Checkbox } from "@/components/ui/checkbox";
import { DataGrid, type DataGridColumn } from "@/components/ui/data-grid";
import { DataGridCell, DataGridHead, DataGridScrollRegion } from "@/components/ui/data-grid-primitives";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PluginRow, PluginUpdateState } from "@/types/dsh-plugins";

export const STATE_META: Record<PluginUpdateState, { label: string; icon: typeof Check; tone: string }> = {
  outdated: { label: "可更新", icon: ArrowUp, tone: "text-warning" },
  current: { label: "已是最新", icon: Check, tone: "text-success" },
  prerelease: { label: "仅预发布", icon: Sparkle, tone: "text-muted-foreground" },
  quarantined: { label: "隔离期内", icon: TriangleAlert, tone: "text-warning" },
  local: { label: "本地", icon: Minus, tone: "text-muted-foreground" },
  unknown: { label: "查询失败", icon: TriangleAlert, tone: "text-destructive" },
};

export const SOURCE_LABEL: Record<string, string> = {
  npm: "npm 私服",
  git: "git",
  local: "本地目录",
  global: "全局 npm",
};

interface PluginTableProps {
  rows: PluginRow[];
  selected: Set<string>;
  active: string | null;
  onActive: (name: string) => void;
  onToggle: (name: string) => void;
  onDetail: (name: string) => void;
  onToggleAll: (checked: boolean) => void;
  /** 用户在详情里显式指定了目标版本的插件，这些行也可以勾选。 */
  targeted?: Set<string>;
  /** 清单还在读取：先给加载态，不要把"正在检查"说成"没有插件"。 */
  loading?: boolean;
  /** 空态文案；筛选到某一类时说明是这一类为空。 */
  emptyText?: string;
}

function StateBadge({ state }: { state: PluginUpdateState }) {
  const meta = STATE_META[state];
  const Icon = meta.icon;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs", meta.tone)}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function PluginTable({
  rows,
  selected,
  active,
  onActive,
  onToggle,
  onDetail,
  onToggleAll,
  targeted,
  loading = false,
  emptyText = "没有可显示的插件",
}: PluginTableProps) {
  const eligible = rows.filter((row) => row.state === "outdated");
  const allChecked = eligible.length > 0 && eligible.every((row) => selected.has(row.name));
  const columns: DataGridColumn<PluginRow>[] = [
    {
      id: "select",
      header: (
        <Checkbox
          checked={allChecked}
          aria-label="勾选全部可更新插件"
          disabled={eligible.length === 0}
          onCheckedChange={(checked) => onToggleAll(checked === true)}
        />
      ),
      size: 44,
      minSize: 44,
      cell: (row) => (
        <DataGridCell className="px-2">
          <Checkbox
            checked={selected.has(row.name)}
            aria-label={"勾选 " + row.name}
            disabled={row.state !== "outdated" && !targeted?.has(row.name)}
            onCheckedChange={() => onToggle(row.name)}
            onClick={(event) => event.stopPropagation()}
          />
        </DataGridCell>
      ),
    },
    {
      id: "name",
      header: "插件",
      value: (row) => row.name,
      sortable: true,
      size: 280,
      minSize: 180,
      cell: (row) => (
        <DataGridHead scope="row" className="h-auto max-w-full px-2 py-1 font-normal">
          <Button
            type="button"
            variant="link"
            size="bare"
            onClick={(event) => {
              event.stopPropagation();
              onActive(row.name);
              onDetail(row.name);
            }}
            className="block max-w-full truncate text-left font-mono text-xs"
            title={row.name}
          >
            {row.name}
          </Button>
        </DataGridHead>
      ),
    },
    {
      id: "installed",
      header: "已装",
      value: (row) => row.installed,
      sortable: true,
      size: 96,
      cell: (row) => (
        <DataGridCell className="px-2">
          <span className="text-muted-foreground font-mono text-xs tabular-nums">{row.installed || "—"}</span>
        </DataGridCell>
      ),
    },
    {
      id: "latest",
      header: "最新",
      value: (row) => row.latest,
      sortable: true,
      size: 104,
      cell: (row) => (
        <DataGridCell className="px-2">
          <span
            className={cn(
              "font-mono text-xs tabular-nums",
              row.state === "outdated" ? "text-foreground font-semibold" : "text-muted-foreground",
            )}
          >
            {row.latest || "—"}
          </span>
        </DataGridCell>
      ),
    },
    {
      id: "source",
      header: "来源",
      value: (row) => SOURCE_LABEL[row.source] ?? row.source,
      sortable: true,
      size: 88,
      cell: (row) => (
        <DataGridCell className="px-2">
          <span className="text-muted-foreground text-xs">{SOURCE_LABEL[row.source] ?? row.source}</span>
        </DataGridCell>
      ),
    },
    {
      id: "state",
      header: "状态",
      value: (row) => STATE_META[row.state].label,
      sortable: true,
      size: 132,
      cell: (row) => (
        <DataGridCell className="px-2">
          <StateBadge state={row.state} />
        </DataGridCell>
      ),
    },
    {
      id: "note",
      header: "备注",
      value: (row) => row.note,
      size: 240,
      cell: (row) => (
        <DataGridCell className="max-w-0 px-2">
          <span className="text-muted-foreground block truncate text-xs" title={row.note}>
            {row.note}
          </span>
        </DataGridCell>
      ),
    },
  ];

  if (loading && rows.length === 0) {
    return (
      <div role="status" aria-busy="true" className="space-y-2 rounded-lg border border-dashed p-4">
        <p className="text-muted-foreground text-sm">正在读取插件清单…</p>
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-7 w-full" />
        ))}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="text-muted-foreground flex min-h-32 items-center justify-center rounded-lg border border-dashed text-sm">
        <CircleSlash className="mr-2 size-4" aria-hidden="true" />
        {emptyText}
      </div>
    );
  }

  return (
    <DataGridScrollRegion label="插件清单，可滚动查看" className="max-h-[min(52dvh,40rem)] min-h-24">
      <DataGrid
        unwrapped
        aria-label="插件清单"
        className="w-full text-left"
        rowHeight={40}
        data={rows}
        columns={columns}
        getRowId={(row) => row.name}
        renderRow={(row, _index, cells) => (
          <tr
            key={row.name}
            aria-current={active === row.name ? "true" : undefined}
            onClick={() => onActive(row.name)}
            className={cn(
              "border-border cursor-default border-b transition-colors last:border-b-0",
              active === row.name ? "bg-accent" : "hover:bg-accent/60",
            )}
          >
            {cells}
          </tr>
        )}
      />
    </DataGridScrollRegion>
  );
}

export function StateInlineBadge({ state }: { state: PluginUpdateState }) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
      <CircleDot className="size-3" aria-hidden="true" />
      {STATE_META[state].label}
    </span>
  );
}
