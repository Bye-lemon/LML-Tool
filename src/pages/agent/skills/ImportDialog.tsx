import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { ImportCandidate, ImportReport } from "@/lib/skill-registry/api";
import { skillRegistryApi, skillRegistryQuery } from "@/lib/skill-registry/api";
import { notifyOperationError, notifyOperationSuccess, queryErrorDescription } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

interface ImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

function keyOf(candidate: ImportCandidate): string {
  return `${candidate.harnessId}:${candidate.name}`;
}

export function ImportDialog({ open, onOpenChange, onCompleted }: ImportDialogProps) {
  const client = useQueryClient();
  const [picked, setPicked] = useState<string[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const candidates = useQuery({
    queryKey: skillRegistryQuery.importCandidates,
    queryFn: () => skillRegistryApi.importCandidates(),
    enabled: open,
    retry: false,
    staleTime: 0,
  });
  const list = candidates.data ?? [];

  function toggle(id: string, next: boolean) {
    setPicked((current) => (next ? [...current, id] : current.filter((item) => item !== id)));
    setReport(null);
  }

  async function execute() {
    // 后端一次只接收一个 Harness 的请求，按 Harness 分组依次执行：
    // 同名技能跨 Harness 同时勾选时，后一次会看到前一次写入的目录并按冲突报出。
    const groups = new Map<string, string[]>();
    for (const candidate of list) {
      if (!picked.includes(keyOf(candidate))) continue;
      groups.set(candidate.harnessId, [...(groups.get(candidate.harnessId) ?? []), candidate.name]);
    }
    setBusy(true);
    setError("");
    try {
      const merged: ImportReport = { dryRun: false, actions: [], imported: 0, conflicts: 0, failed: 0 };
      for (const [harnessId, names] of groups) {
        const next = await skillRegistryApi.importSkills({ harnessId, names, dryRun: false });
        merged.actions.push(...next.actions);
        merged.imported += next.imported;
        merged.conflicts += next.conflicts;
        merged.failed += next.failed;
      }
      setReport(merged);
      setPicked([]);
      onCompleted();
      void client.invalidateQueries({ queryKey: skillRegistryQuery.importCandidates });
      const summary = `导入 ${merged.imported} · 冲突 ${merged.conflicts} · 失败 ${merged.failed}`;
      if (merged.failed > 0) {
        toast.error("导入未全部完成", summary);
      } else if (merged.conflicts > 0) {
        toast.info("导入完成，部分项未改动", summary);
      } else {
        notifyOperationSuccess("导入完成", summary);
      }
    } catch (failure) {
      notifyOperationError("导入失败", failure);
      setError(queryErrorDescription(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={busy}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>从 Harness 导入</DialogTitle>
          <DialogDescription>
            候选是五台 Harness 技能目录下一层里含 SKILL.md 的目录；导入复制到 local/ 并登记
            sources.json，同名技能按冲突处理，不覆盖。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {candidates.isLoading && <p className="text-muted-foreground text-xs">正在扫描技能目录…</p>}
          {candidates.error && (
            <p role="alert" className="text-destructive text-xs">
              {queryErrorDescription(candidates.error)}
            </p>
          )}
          {candidates.data && list.length === 0 && (
            <p className="text-muted-foreground text-xs">五台 Harness 的技能目录里没有含 SKILL.md 的子目录。</p>
          )}

          {list.length > 0 && (
            <ul className="max-h-72 space-y-1 overflow-y-auto overscroll-contain rounded-md border p-2 text-xs">
              {list.map((candidate) => {
                const id = keyOf(candidate);
                return (
                  <li key={id}>
                    <label
                      className={cn(
                        "flex items-start gap-2 rounded-md px-1 py-1",
                        candidate.eligible ? "cursor-pointer" : "cursor-not-allowed opacity-60",
                      )}
                    >
                      <Checkbox
                        aria-label={`${candidate.harnessLabel}/${candidate.name}`}
                        checked={picked.includes(id)}
                        disabled={!candidate.eligible || busy}
                        onCheckedChange={(value) => toggle(id, value === true)}
                      />
                      <span className="min-w-0 space-y-0.5">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="block text-sm">{candidate.name}</span>
                          <Badge variant="outline">{candidate.harnessLabel}</Badge>
                          {candidate.duplicateInRegistry && <Badge variant="warning">仓库已有同名</Badge>}
                        </span>
                        <span className="text-muted-foreground block font-mono break-all">
                          {candidate.reason ?? candidate.path}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}

          {report && (
            <div className="space-y-2">
              <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="success">已执行</Badge>
                <span>
                  导入 {report.imported} · 冲突 {report.conflicts} · 失败 {report.failed}
                </span>
              </div>
              {report.actions.length > 0 ? (
                <ul className="max-h-40 space-y-1 overflow-y-auto overscroll-contain rounded-md border p-2 text-xs">
                  {report.actions.map((action, index) => (
                    <li key={`${action.name}:${index}`} className="flex items-start justify-between gap-3">
                      <span className="min-w-0 truncate">{action.name}</span>
                      <span
                        className={cn("shrink-0 text-right", action.ok ? "text-muted-foreground" : "text-destructive")}
                      >
                        {action.message}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-xs">没有需要执行的动作。</p>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {report ? "关闭" : "取消"}
          </Button>
          <Button type="button" disabled={busy || picked.length === 0} onClick={() => void execute()}>
            {busy ? <Spinner size="xs" /> : null}
            {picked.length > 0 ? `导入 ${picked.length} 个` : "导入"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
