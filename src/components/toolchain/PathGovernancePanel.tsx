import { useCallback, useMemo, useState } from "react";
import { Copy, FolderOpen, Sparkles, Trash2 } from "lucide-react";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableCell } from "@/components/ui/table";
import {
  TableBody,
  TableHeader,
  ToolchainEmptyState,
  ToolchainPathBox,
  ToolchainTable,
  ToolchainTableCell,
  ToolchainTableHead,
  ToolchainTableHeaderRow,
  ToolchainTableRow,
  toolchainTable,
} from "./ToolchainTable";
import { useCleanUserPathMutation } from "@/hooks/useMutations";
import { getInstallConfirmToken, revealPathInExplorer } from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";
import type { PathEntryAuditDto, PathGovernanceDto, PathLayerGovernanceDto } from "@/types/toolchain";
import { MonospacePath } from "./display";

type CleanMode = "duplicates" | "missing" | "all";

const CLEAN_LABELS: Record<CleanMode, string> = {
  duplicates: "清理重复项",
  missing: "清理失效项",
  all: "一键清理",
};

function entryHasIssue(entry: PathEntryAuditDto) {
  return !entry.exists || entry.is_duplicate;
}

function EntryStatusBadges({ entry }: { entry: PathEntryAuditDto }) {
  if (!entry.exists && entry.is_duplicate) {
    return (
      <div className="flex flex-wrap gap-1">
        <Badge variant="destructive" className="text-[10px]">
          失效
        </Badge>
        <Badge variant="warning" className="text-[10px]">
          重复
        </Badge>
      </div>
    );
  }
  if (!entry.exists) {
    return (
      <Badge variant="destructive" className="text-[10px]">
        失效
      </Badge>
    );
  }
  if (entry.is_duplicate) {
    return (
      <Badge variant="warning" className="text-[10px]">
        重复
      </Badge>
    );
  }
  return (
    <Badge variant="success" className="text-[10px]">
      正常
    </Badge>
  );
}

function EntryActions({ entry }: { entry: PathEntryAuditDto }) {
  const handleCopy = useCallback(async () => {
    const text = entry.expanded?.trim() || entry.raw;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已复制路径");
    } catch (e) {
      toast.error("复制失败", String(e));
    }
  }, [entry.expanded, entry.raw]);

  const handleReveal = useCallback(async () => {
    try {
      await revealPathInExplorer(entry.raw);
    } catch (e) {
      toast.error("无法打开资源管理器", String(e));
    }
  }, [entry.raw]);

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        title="复制路径"
        onClick={() => void handleCopy()}
      >
        <Copy className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        title={entry.exists ? "在资源管理器中打开" : "目录不存在，无法打开"}
        disabled={!entry.exists}
        onClick={() => void handleReveal()}
      >
        <FolderOpen className="h-4 w-4" />
      </Button>
    </div>
  );
}

function LayerSummary({ layer }: { layer: PathLayerGovernanceDto }) {
  const issueCount = layer.duplicate_count + layer.missing_count;
  if (issueCount === 0) {
    return <p className="text-muted-foreground text-sm">共 {layer.total} 项，未发现重复或失效目录。</p>;
  }
  return (
    <p className="text-muted-foreground text-sm">
      共 {layer.total} 项：{layer.duplicate_count} 个重复、{layer.missing_count} 个失效目录。
    </p>
  );
}

function LayerTable({ layer, issuesOnly }: { layer: PathLayerGovernanceDto; issuesOnly: boolean }) {
  const rows = useMemo(
    () => (issuesOnly ? layer.entries.filter(entryHasIssue) : layer.entries),
    [issuesOnly, layer.entries],
  );

  if (rows.length === 0) {
    return <ToolchainEmptyState message="暂无需要治理的 PATH 项。" />;
  }

  return (
    <ToolchainTable>
      <TableHeader>
        <ToolchainTableHeaderRow>
          <ToolchainTableHead className="w-12">#</ToolchainTableHead>
          <ToolchainTableHead align="left">原始路径</ToolchainTableHead>
          <ToolchainTableHead className="hidden w-28 md:table-cell">状态</ToolchainTableHead>
          <ToolchainTableHead align="left" className="hidden lg:table-cell">
            展开后
          </ToolchainTableHead>
          <ToolchainTableHead align="right" className="w-20">
            操作
          </ToolchainTableHead>
        </ToolchainTableHeaderRow>
      </TableHeader>
      <TableBody>
        {rows.map((entry, index) => {
          const rowVariant = !entry.exists ? "critical" : entry.is_duplicate ? "warning" : "default";
          return (
            <ToolchainTableRow
              key={`${layer.source}-${entry.index}-${entry.raw}`}
              variant={rowVariant}
              staggerIndex={index}
            >
              <TableCell className={toolchainTable.indexCell}>{entry.index + 1}</TableCell>
              <ToolchainTableCell className="min-w-0" align="left">
                <ToolchainPathBox>
                  <MonospacePath value={entry.raw} />
                </ToolchainPathBox>
                {entry.is_duplicate && entry.duplicate_of_index != null ? (
                  <p className="text-muted-foreground mt-1.5 text-[11px]">与第 {entry.duplicate_of_index + 1} 项重复</p>
                ) : null}
                <div className="mt-1.5 md:hidden">
                  <EntryStatusBadges entry={entry} />
                </div>
              </ToolchainTableCell>
              <ToolchainTableCell className="hidden md:table-cell">
                <EntryStatusBadges entry={entry} />
              </ToolchainTableCell>
              <ToolchainTableCell className="hidden min-w-0 lg:table-cell" align="left">
                {entry.expanded && entry.expanded !== entry.raw ? (
                  <ToolchainPathBox>
                    <MonospacePath value={entry.expanded} />
                  </ToolchainPathBox>
                ) : (
                  <span className="text-muted-foreground text-xs">—</span>
                )}
              </ToolchainTableCell>
              <ToolchainTableCell align="right">
                <EntryActions entry={entry} />
              </ToolchainTableCell>
            </ToolchainTableRow>
          );
        })}
      </TableBody>
    </ToolchainTable>
  );
}

function UserPathCleanActions({ layer, onRefresh }: { layer: PathLayerGovernanceDto; onRefresh?: () => void }) {
  const { showConfirm, showAlert } = useModals();
  const cleanUserPath = useCleanUserPathMutation();
  const [cleaningMode, setCleaningMode] = useState<CleanMode | null>(null);

  const issueCount = layer.duplicate_count + layer.missing_count;

  const handleClean = useCallback(
    async (mode: CleanMode) => {
      const parts: string[] = [];
      if (mode === "duplicates" || mode === "all") {
        parts.push(`移除 ${layer.duplicate_count} 个重复项（保留首次出现）`);
      }
      if (mode === "missing" || mode === "all") {
        parts.push(`移除 ${layer.missing_count} 个失效目录`);
      }

      const ok = await showConfirm(
        CLEAN_LABELS[mode],
        `将修改 Windows 用户环境变量 PATH（HKCU），仅影响当前用户：\n\n${parts.join("\n")}\n\n是否继续？`,
        { confirmText: "清理", danger: true },
      );
      if (!ok) return;

      setCleaningMode(mode);
      try {
        const token = await getInstallConfirmToken(`path-clean-${mode}`);
        const res = await cleanUserPath.mutateAsync({ mode, confirmToken: token });
        await showAlert(res.removed_duplicates + res.removed_missing > 0 ? "已清理" : "无需清理", res.message);
        onRefresh?.();
      } catch (err) {
        await showAlert("清理失败", String(err));
      } finally {
        setCleaningMode(null);
      }
    },
    [cleanUserPath, layer.duplicate_count, layer.missing_count, onRefresh, showAlert, showConfirm],
  );

  if (issueCount === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {layer.duplicate_count > 0 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={cleaningMode != null}
          onClick={() => void handleClean("duplicates")}
        >
          {cleaningMode === "duplicates" ? null : <Trash2 className="h-4 w-4" />}
          清理重复
        </Button>
      ) : null}
      {layer.missing_count > 0 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={cleaningMode != null}
          onClick={() => void handleClean("missing")}
        >
          {cleaningMode === "missing" ? null : <Trash2 className="h-4 w-4" />}
          清理失效
        </Button>
      ) : null}
      {layer.duplicate_count > 0 && layer.missing_count > 0 ? (
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={cleaningMode != null}
          onClick={() => void handleClean("all")}
        >
          {cleaningMode === "all" ? null : <Sparkles className="h-4 w-4" />}
          一键清理
        </Button>
      ) : null}
    </div>
  );
}

export function PathGovernancePanel({
  governance,
  onRefresh,
}: {
  governance: PathGovernanceDto;
  onRefresh?: () => void;
}) {
  const [issuesOnly, setIssuesOnly] = useState(true);
  const processIssues = governance.process.duplicate_count + governance.process.missing_count;
  const userIssues = governance.user ? governance.user.duplicate_count + governance.user.missing_count : 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
        <LayerSummary layer={governance.process} />
        <Button type="button" variant="outline" size="sm" onClick={() => setIssuesOnly((v) => !v)}>
          {issuesOnly ? "显示全部" : "仅问题项"}
        </Button>
      </div>

      <Tabs defaultValue="process">
        <div className="px-5">
          <TabsList>
            <TabsTrigger value="process">
              进程 PATH
              {processIssues > 0 ? (
                <Badge variant="warning" className="ml-1.5 text-[10px]">
                  {processIssues}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="user" disabled={!governance.user}>
              用户 PATH
              {userIssues > 0 ? (
                <Badge variant="warning" className="ml-1.5 text-[10px]">
                  {userIssues}
                </Badge>
              ) : null}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="process" className="mt-0">
          {processIssues > 0 ? (
            <p className="text-muted-foreground border-b px-5 py-2 text-xs">
              进程 PATH 为系统与用户合并结果，此处只读；清理请切换到「用户 PATH」。
            </p>
          ) : null}
          <LayerTable layer={governance.process} issuesOnly={issuesOnly} />
        </TabsContent>

        <TabsContent value="user" className="mt-0">
          {governance.user ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
                <LayerSummary layer={governance.user} />
                <UserPathCleanActions layer={governance.user} onRefresh={onRefresh} />
              </div>
              <LayerTable layer={governance.user} issuesOnly={issuesOnly} />
            </>
          ) : (
            <ToolchainEmptyState message="未读取到用户级 PATH。" />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
