import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, History, RefreshCw, X, Zap } from "lucide-react";
import { AlertTriangle } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import {
  DataTableCard,
  DataTableCell,
  DataTableHead,
  DataTableHeaderRow,
  DataTableRow,
} from "@/components/layout/DataTableCard";
import { LoadingOverlay } from "@/components/layout/motion";
import { TablePageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableHeader } from "@/components/ui/table";
import { MirrorApplyResultDialog, type MirrorApplyErrorItem } from "@/components/mirrors/MirrorApplyResultDialog";
import { useApplyMirrorPresetMutation, useRestoreMirrorBackupMutation } from "@/hooks/useMutations";
import { useMirrorBackupsQuery, useMirrorsConfigStatusQuery, useMirrorsScanQuery } from "@/hooks/useMirrorsQueries";
import { ROUTES } from "@/lib/routes";
import { isTauriRuntime } from "@/lib/tools";
import {
  DOMESTIC_MIRROR_PRESETS,
  OFFICIAL_MIRROR_PRESETS,
  presetsForEcosystem,
  type MirrorApplyScope,
  type MirrorSnapshotDto,
  type ApplyMirrorReportDto,
} from "@/types/mirrors";

const NODE_PROJECT_DIR_KEY = "lml-tool-node-project-dir";
const BUN_PROJECT_DIR_KEY = "lml-tool-bun-project-dir";
const MIRRORS_SCAN_PROJECT_DIR_KEY = "lml-tool-mirrors-scan-project-dir";

function readDefaultScanProjectDir(): string | null {
  try {
    return (
      localStorage.getItem(MIRRORS_SCAN_PROJECT_DIR_KEY) ??
      localStorage.getItem(NODE_PROJECT_DIR_KEY) ??
      localStorage.getItem(BUN_PROJECT_DIR_KEY)
    );
  } catch {
    return null;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function driftBadge(snapshot: MirrorSnapshotDto) {
  if (!snapshot.writable) {
    return (
      <Badge variant="outline" className="text-[10px]">
        需在环境变量页切换
      </Badge>
    );
  }
  if (snapshot.drifted) {
    return (
      <Badge variant="destructive" className="text-[10px]">
        漂移
      </Badge>
    );
  }
  return (
    <Badge variant="success" className="text-[10px]">
      一致
    </Badge>
  );
}

function ApplyPresetDialog({
  open,
  snapshot,
  onOpenChange,
  onConfirm,
  applying,
}: {
  open: boolean;
  snapshot: MirrorSnapshotDto | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (presetId: string, scope: MirrorApplyScope) => void;
  applying: boolean;
}) {
  const [presetId, setPresetId] = useState("");
  const [scope, setScope] = useState<MirrorApplyScope>("both");

  const presets = snapshot ? presetsForEcosystem(snapshot.ecosystem) : [];
  const effectivePreset = presetId || snapshot?.expected_preset_id || presets[0]?.id || "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>应用镜像 preset</DialogTitle>
          <DialogDescription>
            {snapshot?.label || snapshot?.ecosystem} · 选择 preset 与作用域。变量级写入
            HKCU；文件级写入对应配置文件（写入前自动备份）。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Preset</Label>
            <Select value={effectivePreset} onValueChange={setPresetId}>
              <SelectTrigger>
                <SelectValue placeholder="选择 preset" />
              </SelectTrigger>
              <SelectContent>
                {presets.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label || p.id} — <span className="font-mono text-xs">{p.url}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>作用域</Label>
            <RadioGroup value={scope} onValueChange={(v) => setScope(v as MirrorApplyScope)} className="grid gap-2">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="env" id="scope-env" />
                <Label htmlFor="scope-env" className="font-normal">
                  仅环境变量（env）
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="file" id="scope-file" />
                <Label htmlFor="scope-file" className="font-normal">
                  仅配置文件（file）
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="both" id="scope-both" />
                <Label htmlFor="scope-both" className="font-normal">
                  两者（both）
                </Label>
              </div>
            </RadioGroup>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            disabled={!effectivePreset || applying}
            onClick={() => onConfirm(effectivePreset, scope)}
          >
            {applying ? <Spinner size="xs" /> : null}
            应用
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function MirrorsPage() {
  const { showConfirm, showAlert } = useModals();
  const applyPreset = useApplyMirrorPresetMutation();
  const restoreBackup = useRestoreMirrorBackupMutation();
  const [projectDir, setProjectDir] = useState<string | null>(() => readDefaultScanProjectDir());
  const { data: snapshots = [], isLoading, isFetching, error, refetch } = useMirrorsScanQuery(projectDir);
  const { data: configStatus } = useMirrorsConfigStatusQuery();

  const [applyTarget, setApplyTarget] = useState<MirrorSnapshotDto | null>(null);
  const [backupEcosystem, setBackupEcosystem] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<{
    reports: ApplyMirrorReportDto[];
    errors: MirrorApplyErrorItem[];
  } | null>(null);

  const { data: backups = [], isFetching: backupsLoading } = useMirrorBackupsQuery(
    backupEcosystem ?? "",
    !!backupEcosystem,
  );

  const refreshing = isFetching && !isLoading;
  const applying = applyPreset.isPending;
  const restoring = restoreBackup.isPending;

  const persistProjectDir = useCallback((dir: string | null) => {
    setProjectDir(dir);
    try {
      if (dir) localStorage.setItem(MIRRORS_SCAN_PROJECT_DIR_KEY, dir);
      else localStorage.removeItem(MIRRORS_SCAN_PROJECT_DIR_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const handlePickProjectDir = useCallback(async () => {
    if (!isTauriRuntime()) {
      await showAlert("不可用", "选择目录需要在 Tauri 桌面环境中运行。");
      return;
    }
    try {
      const picked = await openDialog({ directory: true, multiple: false });
      if (typeof picked === "string" && picked.trim()) {
        persistProjectDir(picked);
      }
    } catch (e) {
      await showAlert("选择目录失败", String(e));
    }
  }, [showAlert, persistProjectDir]);

  const handleClearProjectDir = useCallback(() => {
    persistProjectDir(null);
  }, [persistProjectDir]);

  const handleRefresh = useCallback(async () => {
    try {
      await refetch();
    } catch (e) {
      await showAlert("刷新失败", String(e));
    }
  }, [refetch, showAlert]);

  const runApply = useCallback(
    async (ecosystem: string, presetId: string, scope: MirrorApplyScope) => {
      try {
        const report = await applyPreset.mutateAsync({ ecosystem, presetId, scope });
        setApplyTarget(null);
        setApplyResult({ reports: [report], errors: [] });
        await refetch();
      } catch (err) {
        await showAlert("应用失败", String(err));
      }
    },
    [applyPreset, showAlert, refetch],
  );

  const handleApplyDialog = useCallback(
    (presetId: string, scope: MirrorApplyScope) => {
      if (!applyTarget) return;
      void runApply(applyTarget.ecosystem, presetId, scope);
    },
    [applyTarget, runApply],
  );

  const handleRestoreOfficial = useCallback(
    async (snapshot: MirrorSnapshotDto) => {
      const presetId = OFFICIAL_MIRROR_PRESETS[snapshot.ecosystem];
      if (!presetId) {
        await showAlert("无法恢复", `生态 ${snapshot.ecosystem} 未配置官方 preset 映射`);
        return;
      }
      const ok = await showConfirm(
        "恢复官方源",
        `将应用官方 preset「${presetId}」（作用域 both）到 ${snapshot.label || snapshot.ecosystem}。是否继续？`,
        { confirmText: "恢复" },
      );
      if (!ok) return;
      await runApply(snapshot.ecosystem, presetId, "both");
    },
    [showConfirm, showAlert, runApply],
  );

  const handleBatchDomestic = useCallback(async () => {
    const lines = DOMESTIC_MIRROR_PRESETS.map((p) => `· ${p.ecosystem} → ${p.presetId}`).join("\n");
    const ok = await showConfirm("一键国内源", `将为以下生态应用 preset（作用域 both）：\n\n${lines}\n\n是否继续？`, {
      confirmText: "全部应用",
    });
    if (!ok) return;
    const reports: ApplyMirrorReportDto[] = [];
    const errors: MirrorApplyErrorItem[] = [];
    for (const item of DOMESTIC_MIRROR_PRESETS) {
      try {
        const report = await applyPreset.mutateAsync({
          ecosystem: item.ecosystem,
          presetId: item.presetId,
          scope: "both",
        });
        reports.push(report);
      } catch (e) {
        errors.push({ label: item.ecosystem, message: String(e) });
      }
    }
    setApplyResult({ reports, errors });
    await refetch();
  }, [showConfirm, applyPreset, refetch]);

  const handleRestoreBackup = useCallback(
    async (backupId: string, originalPath?: string) => {
      const ok = await showConfirm("恢复备份", `将恢复备份到原路径：\n${originalPath || backupId}\n\n是否继续？`, {
        confirmText: "恢复",
        danger: true,
      });
      if (!ok) return;
      try {
        const msg = await restoreBackup.mutateAsync(backupId);
        await showAlert("恢复完成", msg);
        await refetch();
      } catch (err) {
        await showAlert("恢复失败", String(err));
      }
    },
    [showConfirm, showAlert, restoreBackup, refetch],
  );

  const driftCount = useMemo(() => snapshots.filter((s) => s.drifted && s.writable).length, [snapshots]);

  const configAlert = useMemo(() => {
    if (!configStatus?.missing?.length) return null;
    return configStatus;
  }, [configStatus]);

  const lead = useMemo(
    () => (
      <>
        聚合 npm / pip / uv / Bun / Go / Cargo / Maven 等镜像现状，与 <code>config.toml</code> 中{" "}
        <code>[mirrors.*]</code> 期望对比。变量级与{" "}
        <Link to={ROUTES.env} className="text-primary underline-offset-4 hover:underline">
          环境变量
        </Link>{" "}
        页联动；应用后请<strong>新开终端</strong>。
      </>
    ),
    [],
  );

  if (isLoading) {
    return (
      <PageShell noEnter>
        <TablePageSkeleton rows={8} />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <ToolPageHead
        kicker="Mirrors"
        title="镜像加速"
        lead={lead}
        actions={
          <>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={applying}
              onClick={() => void handleBatchDomestic()}
            >
              {applying ? <Spinner size="sm" /> : <Zap className="h-4 w-4" />}
              一键国内源
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              {refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
              刷新
            </Button>
          </>
        }
      />

      <div className="relative space-y-5" aria-live="polite">
        <LoadingOverlay show={refreshing} label="刷新中…" />

        <DataTableCard
          title="项目目录（.npmrc / pyproject.toml / bunfig 等）"
          headerActions={
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => void handlePickProjectDir()}>
                <FolderOpen className="h-4 w-4" />
                选择项目目录
              </Button>
              {projectDir ? (
                <Button type="button" variant="ghost" size="sm" onClick={handleClearProjectDir}>
                  <X className="h-4 w-4" />
                  清除
                </Button>
              ) : null}
            </>
          }
        >
          {projectDir ? (
            <code className="text-muted-foreground block font-mono text-xs break-all">{projectDir}</code>
          ) : (
            <p className="text-muted-foreground text-sm">
              未选择项目目录时仅扫描全局配置；默认会尝试读取 Node / Bun 页保存的项目路径。
            </p>
          )}
        </DataTableCard>
        {configAlert ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>镜像配置不完整</AlertTitle>
            <AlertDescription>
              {configStatus?.message || "部分 config.toml 段缺失，应用 preset 时可能跳过 env 或 file 层。"}
              {configStatus?.missing?.length ? (
                <ul className="mt-2 list-inside list-disc text-sm">
                  {configStatus.missing.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2">
                请在{" "}
                <Link
                  to={ROUTES.settingsSection("mirrors")}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  设置 → 镜像
                </Link>{" "}
                补全配置，或合并示例 <code className="font-mono text-xs">samples/mirrors.toml</code>。
              </p>
            </AlertDescription>
          </Alert>
        ) : null}

        {driftCount > 0 ? (
          <Alert>
            <AlertDescription>
              检测到 <strong>{driftCount}</strong> 个生态与期望 preset 不一致（漂移）。可逐行应用 preset
              或使用一键国内源。
            </AlertDescription>
          </Alert>
        ) : null}

        {error ? (
          <QueryErrorState title="扫描失败" error={error} onRetry={() => void handleRefresh()} />
        ) : snapshots.length === 0 ? (
          <EmptyState title="暂无镜像数据" description="后端 scan 尚未返回结果，或本机未配置相关生态。" />
        ) : (
          <DataTableCard title="全生态镜像快照" flush>
            <Table>
              <TableHeader>
                <DataTableHeaderRow>
                  <DataTableHead align="left">生态</DataTableHead>
                  <DataTableHead align="left">当前 URL</DataTableHead>
                  <DataTableHead align="left" className="hidden lg:table-cell">
                    来源
                  </DataTableHead>
                  <DataTableHead className="hidden md:table-cell">期望 preset</DataTableHead>
                  <DataTableHead>状态</DataTableHead>
                  <DataTableHead align="right">操作</DataTableHead>
                </DataTableHeaderRow>
              </TableHeader>
              <TableBody>
                {snapshots.map((row, rowIndex) => (
                  <DataTableRow
                    key={row.ecosystem}
                    variant={row.drifted && row.writable ? "warning" : "default"}
                    staggerIndex={rowIndex}
                  >
                    <DataTableCell align="left" className="font-medium">
                      {row.label || row.ecosystem}
                    </DataTableCell>
                    <DataTableCell align="left" className="max-w-[220px] truncate font-mono text-xs">
                      <span className="block truncate" title={row.current_url ?? ""}>
                        {row.current_url?.trim() || "—"}
                      </span>
                    </DataTableCell>
                    <DataTableCell
                      align="left"
                      className="text-muted-foreground hidden max-w-[160px] truncate text-xs lg:table-cell"
                    >
                      {row.current_source?.trim() || "—"}
                    </DataTableCell>
                    <DataTableCell className="hidden md:table-cell">
                      <code className="font-mono text-xs">{row.expected_preset_id?.trim() || "—"}</code>
                    </DataTableCell>
                    <DataTableCell>{driftBadge(row)}</DataTableCell>
                    <DataTableCell align="right">
                      <div className="flex flex-wrap justify-end gap-1">
                        {!row.writable ? (
                          <Button type="button" variant="outline" size="sm" asChild>
                            <Link to={ROUTES.env}>去环境变量页</Link>
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={applying || presetsForEcosystem(row.ecosystem).length === 0}
                              onClick={() => setApplyTarget(row)}
                            >
                              应用
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={applying}
                              onClick={() => void handleRestoreOfficial(row)}
                            >
                              官方
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="查看备份"
                              onClick={() => setBackupEcosystem(row.ecosystem)}
                            >
                              <History className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </DataTableCell>
                  </DataTableRow>
                ))}
              </TableBody>
            </Table>
          </DataTableCard>
        )}
      </div>

      <ApplyPresetDialog
        open={!!applyTarget}
        snapshot={applyTarget}
        onOpenChange={(open) => !open && setApplyTarget(null)}
        onConfirm={handleApplyDialog}
        applying={applying}
      />

      <MirrorApplyResultDialog
        open={!!applyResult}
        onOpenChange={(open) => !open && setApplyResult(null)}
        reports={applyResult?.reports ?? []}
        errors={applyResult?.errors ?? []}
      />

      <Sheet open={!!backupEcosystem} onOpenChange={(open) => !open && setBackupEcosystem(null)}>
        <SheetContent className="flex w-full flex-col sm:max-w-md">
          <SheetHeader>
            <SheetTitle>配置文件备份</SheetTitle>
            <SheetDescription>
              生态 <code className="font-mono">{backupEcosystem}</code> · 最近 20 份 · 恢复前会再次确认
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto py-4">
            {backupsLoading ? (
              <div className="flex justify-center py-8">
                <Spinner />
              </div>
            ) : backups.length === 0 ? (
              <p className="text-muted-foreground text-sm">暂无备份记录</p>
            ) : (
              <ul className="space-y-2">
                {backups.map((b) => (
                  <li key={b.id} className="bg-muted/30 flex flex-col gap-2 rounded-lg border px-3 py-2 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium">{b.id}</span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {b.created_at} · {formatBytes(b.size_bytes)}
                      </span>
                    </div>
                    <code className="text-muted-foreground truncate font-mono text-[11px]" title={b.original_path}>
                      {b.original_path}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="self-start"
                      disabled={restoring}
                      onClick={() => void handleRestoreBackup(b.id, b.original_path)}
                    >
                      {restoring ? <Spinner size="xs" /> : null}
                      恢复此备份
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}
