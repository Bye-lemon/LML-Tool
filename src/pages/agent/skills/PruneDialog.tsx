import { useState } from "react";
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
import type { LinkReport, RegistryTarget } from "@/lib/skill-registry/api";
import { skillRegistryApi } from "@/lib/skill-registry/api";
import { notifyOperationError, notifyOperationSuccess, queryErrorDescription } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { targetLabel } from "@/pages/agent/skills/labels";

interface PruneDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: RegistryTarget[];
  onCompleted: () => void;
}

export function PruneDialog({ open, onOpenChange, targets, onCompleted }: PruneDialogProps) {
  // 技能目录不存在的目标后端按跳过处理，这里也不预先勾上。
  const [picked, setPicked] = useState<string[]>(() =>
    targets.filter((target) => target.exists).map((target) => target.id),
  );
  const [report, setReport] = useState<LinkReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function toggleTarget(id: string, next: boolean) {
    setPicked((current) => (next ? [...current, id] : current.filter((item) => item !== id)));
    setReport(null);
  }

  async function preview() {
    setBusy(true);
    setError("");
    try {
      setReport(await skillRegistryApi.prune({ targets: picked, dryRun: true }));
    } catch (failure) {
      setError(queryErrorDescription(failure));
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    setBusy(true);
    try {
      const result = await skillRegistryApi.prune({ targets: picked, dryRun: false });
      setReport(result);
      onCompleted();
      const summary = `移除 ${result.removed} · 失败 ${result.failed}`;
      if (result.failed > 0) {
        toast.error("清理未全部完成", summary);
      } else if (result.removed > 0) {
        notifyOperationSuccess("已清理断链", summary);
      } else {
        toast.info("没有可清理的断链");
      }
    } catch (failure) {
      notifyOperationError("清理断链失败", failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={busy}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>清理断链</DialogTitle>
          <DialogDescription>
            只删除指向仓库内、且目标已不存在的链接；指向他处或真实目录一律保持原状。预览不删除。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">目标</legend>
            {targets.map((target) => (
              <label
                key={target.id}
                className={cn(
                  "flex items-start gap-2 rounded-md border px-3 py-2",
                  target.exists ? "cursor-pointer" : "cursor-not-allowed opacity-60",
                )}
              >
                <Checkbox
                  checked={picked.includes(target.id)}
                  disabled={busy || !target.exists}
                  onCheckedChange={(value) => toggleTarget(target.id, value === true)}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm">{target.label}</span>
                  <span className="text-muted-foreground block font-mono text-xs break-all">{target.path}</span>
                  {!target.exists && (
                    <span className="text-muted-foreground block text-xs">技能目录不存在，清理会跳过</span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>

          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}

          {report && (
            <div className="space-y-2">
              <p role="status" className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant={report.dryRun ? "outline" : "success"}>{report.dryRun ? "预演" : "已执行"}</Badge>
                <span>
                  {report.dryRun ? "将移除" : "已移除"} {report.removed} · 失败 {report.failed}
                </span>
              </p>
              {report.actions.length > 0 ? (
                <ul className="max-h-56 space-y-1 overflow-y-auto overscroll-contain rounded-md border p-2 text-xs">
                  {report.actions.map((action, index) => (
                    <li
                      key={`${action.skill}:${action.target}:${index}`}
                      className="flex items-start justify-between gap-3"
                    >
                      <span className="min-w-0 truncate">
                        {action.skill} → {targetLabel(action.target, targets)}
                      </span>
                      <span
                        className={cn("shrink-0 text-right", action.ok ? "text-muted-foreground" : "text-destructive")}
                      >
                        {action.message}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-xs">没有可清理的断链。</p>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" variant="outline" disabled={busy || picked.length === 0} onClick={() => void preview()}>
            {busy && !report ? <Spinner size="xs" /> : null}
            预演
          </Button>
          <Button type="button" disabled={busy || !report || !report.dryRun} onClick={() => void execute()}>
            {busy && report ? <Spinner size="xs" /> : null}
            执行清理
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
