import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, RefreshCw, RotateCcw, SquareTerminal, X } from "lucide-react";
import { useModals } from "@/components/layout/ConfirmProvider";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageShell } from "@/components/layout/PageShell";
import { TablePageSkeleton } from "@/components/layout/PageSkeletons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRecords,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { MonospacePath } from "@/components/ui/path-display";
import { notifyOperationError, notifyOperationSuccess, queryErrorDescription } from "@/lib/feedback";
import {
  harnessRegistryApi,
  harnessRegistryQuery,
  type HarnessEntry,
  type HarnessPathField,
  type HarnessRegistryView,
} from "@/lib/harness-registry/api";
import { isTauriRuntime } from "@/lib/tools-constants";
import { cn } from "@/lib/utils";

const PAGE_HELP =
  "可执行文件按 PATH、%APPDATA%\\npm 的 shim、已知安装目录依次判定。覆盖只改本页显示的路径，不写入各 Harness 自身配置；重置删除该 Harness 的全部覆盖并回到自动探测，目录内容不会被移动或删除。";

type PathExistenceField = "configExists" | "skillsExists" | "sessionsExists";

const PATH_FIELDS: {
  field: HarnessPathField;
  label: string;
  exists: PathExistenceField;
}[] = [
  { field: "configDir", label: "配置目录", exists: "configExists" },
  { field: "skillsDir", label: "技能目录", exists: "skillsExists" },
  { field: "sessionsDir", label: "会话目录", exists: "sessionsExists" },
];

const STATUS = {
  installed: { label: "已安装", variant: "success" },
  missing: { label: "未安装", variant: "outline" },
  configMissing: { label: "配置目录缺失", variant: "warning" },
} as const;

function statusOf(entry: HarnessEntry) {
  if (!entry.installed) return STATUS.missing;
  if (!entry.configExists) return STATUS.configMissing;
  return STATUS.installed;
}

export default function HarnessConfigPage() {
  const native = isTauriRuntime();
  const client = useQueryClient();
  const { showConfirm } = useModals();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [dismissedWarning, setDismissedWarning] = useState<string | null>(null);

  const entries = useQuery({
    queryKey: harnessRegistryQuery.entries,
    queryFn: () => harnessRegistryApi.list(),
    enabled: native,
    retry: false,
    staleTime: 15000,
    refetchOnWindowFocus: false,
  });

  const rows = entries.data?.entries ?? [];
  const deliveredWarning = entries.data?.warning ?? null;
  const warning = deliveredWarning && deliveredWarning !== dismissedWarning ? deliveredWarning : null;
  const apply = (next: HarnessRegistryView) => client.setQueryData(harnessRegistryQuery.entries, next);

  async function scan() {
    setScanning(true);
    try {
      apply(await harnessRegistryApi.scan());
    } catch (failure) {
      notifyOperationError("扫描失败", failure);
    } finally {
      setScanning(false);
    }
  }

  async function changePath(entry: HarnessEntry, field: HarnessPathField, label: string) {
    try {
      const picked = await openDialog({ directory: true, multiple: false, title: label });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (!path) return;
      setBusyId(entry.id);
      apply(await harnessRegistryApi.setOverride(entry.id, field, path));
      notifyOperationSuccess("已覆盖路径", path);
    } catch (failure) {
      notifyOperationError("覆盖路径失败", failure);
    } finally {
      setBusyId(null);
    }
  }

  async function resetPaths(entry: HarnessEntry) {
    const ok = await showConfirm(
      "重置路径覆盖",
      `将删除「${entry.label}」的全部路径覆盖，回到自动探测。目录内容不会被移动或删除。`,
      { confirmText: "重置", danger: true },
    );
    if (!ok) return;
    try {
      setBusyId(entry.id);
      apply(await harnessRegistryApi.reset(entry.id));
      notifyOperationSuccess("已重置路径", entry.label);
    } catch (failure) {
      notifyOperationError("重置路径失败", failure);
    } finally {
      setBusyId(null);
    }
  }

  const head = (
    <ToolPageHead
      title="Harness 配置"
      help={PAGE_HELP}
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={!native || scanning || entries.isFetching}
          onClick={() => void scan()}
        >
          <RefreshCw className={cn("size-4", (scanning || entries.isFetching) && "animate-spin")} />
          扫描
        </Button>
      }
    />
  );

  if (!native) {
    return (
      <PageShell wide>
        {head}
        <p className="text-warning mb-4 rounded-lg border p-4 text-sm">
          请在 Tauri 桌面应用中使用此工具。浏览器页面无法读取本机可执行文件、配置目录与版本。
        </p>
      </PageShell>
    );
  }

  if (entries.isLoading) {
    return (
      <PageShell wide>
        <TablePageSkeleton rows={5} />
      </PageShell>
    );
  }

  if (entries.error) {
    return (
      <PageShell wide>
        {head}
        <EmptyState
          variant="error"
          icon={SquareTerminal}
          title="读取 Harness 状态失败"
          description={queryErrorDescription(entries.error)}
          action={
            <Button variant="outline" size="sm" onClick={() => void entries.refetch()}>
              重试
            </Button>
          }
        />
      </PageShell>
    );
  }

  const records = rows.map((entry) => {
    const status = statusOf(entry);
    const busy = busyId === entry.id;
    const notes = entry.notes.join(" · ");
    return {
      id: entry.id,
      cells: [
        <DataGridHead scope="row" className="h-auto max-w-[16rem] px-2 py-2 font-normal">
          <span className="block truncate">{entry.label}</span>
          {notes && (
            <span className="text-muted-foreground mt-0.5 block truncate text-xs" title={notes}>
              {notes}
            </span>
          )}
        </DataGridHead>,
        <DataGridCell>
          <Badge variant={status.variant}>{status.label}</Badge>
        </DataGridCell>,
        <DataGridCell className="font-mono text-xs tabular-nums">{entry.version ?? "—"}</DataGridCell>,
        <DataGridCell className="max-w-[18rem]">
          {entry.exe ? (
            <MonospacePath value={entry.exe} mode="truncate" />
          ) : (
            <span className="text-muted-foreground text-xs">未找到</span>
          )}
        </DataGridCell>,
        ...PATH_FIELDS.map(({ field, label, exists }) => (
          <DataGridCell key={field} className="max-w-[18rem]">
            <div className="flex items-center gap-1">
              {entry[exists] ? (
                <MonospacePath value={entry[field]} mode="truncate" className="min-w-0 flex-1" />
              ) : (
                <span className="text-warning min-w-0 flex-1 truncate text-xs" title={entry[field]}>
                  目录缺失
                </span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label={`选择${entry.label}的${label}`}
                title={`选择${label}`}
                disabled={busy}
                onClick={() => void changePath(entry, field, label)}
              >
                <FolderOpen className="size-4" />
              </Button>
            </div>
          </DataGridCell>
        )),
        <DataGridCell>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || entry.source === "auto"}
            title={entry.source === "auto" ? "没有路径覆盖可重置" : undefined}
            onClick={() => void resetPaths(entry)}
          >
            <RotateCcw className="size-4" />
            重置
          </Button>
        </DataGridCell>,
      ],
      renderRow: (cells: ReactNode) => (
        <DataGridRow className={entry.installed ? undefined : "opacity-60"}>{cells}</DataGridRow>
      ),
    };
  });

  return (
    <PageShell wide>
      {head}
      {warning && (
        <div
          role="alert"
          className="border-warning/30 bg-warning-surface text-warning mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"
        >
          <p className="min-w-0 flex-1 break-words">{warning}</p>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0"
            aria-label="关闭提示"
            title="关闭提示"
            onClick={() => setDismissedWarning(deliveredWarning)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      <DataGridScrollRegion
        label="Harness 配置，可横向滚动"
        axis="horizontal"
        focusable={rows.length > 0}
        className="bg-card rounded-lg border"
      >
        <DataGridRecords
          unwrapped
          aria-label="Harness 配置"
          className="min-w-[64rem]"
          records={records}
          header={
            <DataGridHeader>
              <DataGridRow>
                <DataGridHead scope="col">Harness</DataGridHead>
                <DataGridHead scope="col">状态</DataGridHead>
                <DataGridHead scope="col">版本</DataGridHead>
                <DataGridHead scope="col">可执行文件</DataGridHead>
                {PATH_FIELDS.map(({ field, label }) => (
                  <DataGridHead key={field} scope="col">
                    {label}
                  </DataGridHead>
                ))}
                <DataGridHead scope="col">操作</DataGridHead>
              </DataGridRow>
            </DataGridHeader>
          }
        />
      </DataGridScrollRegion>
    </PageShell>
  );
}
