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
import { LINK_ACTION_LABELS, targetLabel } from "@/pages/agent/skills/labels";

interface DistributeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: RegistryTarget[];
  /** null 表示只能分发仓库内全部技能。 */
  names: string[] | null;
  allSkillNames: string[];
  initialTargets?: string[];
  onCompleted: () => void;
}

export function DistributeDialog({
  open,
  onOpenChange,
  targets,
  names,
  allSkillNames,
  initialTargets,
  onCompleted,
}: DistributeDialogProps) {
  const [all, setAll] = useState(names === null);
  const usable = targets.filter((target) => target.exists);
  const [picked, setPicked] = useState<string[]>(() => {
    // 技能目录不存在时后端按跳过处理，这里也不预先勾上。
    const preferred = (initialTargets ?? []).filter((id) => usable.some((target) => target.id === id));
    return preferred.length > 0 ? preferred : usable.map((target) => target.id);
  });
  const [report, setReport] = useState<LinkReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const scopeLabel = all ? `仓库内全部 ${allSkillNames.length} 个技能` : (names ?? []).join("、");

  function toggleTarget(id: string, next: boolean) {
    setPicked((current) => (next ? [...current, id] : current.filter((item) => item !== id)));
    setReport(null);
  }

  async function preview() {
    setBusy(true);
    setError("");
    try {
      const next = await skillRegistryApi.link({
        names: all ? undefined : (names ?? []),
        targets: picked,
        dryRun: true,
      });
      setReport(next);
    } catch (failure) {
      setError(queryErrorDescription(failure));
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    setBusy(true);
    try {
      const result = await skillRegistryApi.link({
        names: all ? undefined : (names ?? []),
        targets: picked,
        dryRun: false,
      });
      // 结果留在对话框里：失败项与冲突项只在 toast 里一闪而过会看不清。
      setReport(result);
      onCompleted();
      const summary = `新建 ${result.created} · 改指 ${result.repointed} · 跳过 ${result.skipped} · 冲突 ${result.conflicts} · 失败 ${result.failed}`;
      if (result.failed > 0) {
        toast.error("分发未全部完成", summary);
      } else if (result.conflicts > 0) {
        toast.info("分发完成，部分项未改动", summary);
      } else {
        notifyOperationSuccess("分发完成", summary);
      }
    } catch (failure) {
      notifyOperationError("分发失败", failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={busy}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>分发技能</DialogTitle>
          <DialogDescription>
            预演只返回动作计划，不写链接；执行会创建或改指 junction，冲突项保持原状。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">目标</legend>
            {targets.map((target) => (
              <label key={target.id} className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2">
                <Checkbox
                  checked={picked.includes(target.id)}
                  disabled={busy || !target.exists}
                  onCheckedChange={(value) => toggleTarget(target.id, value === true)}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm">{target.label}</span>
                  <span className="text-muted-foreground block font-mono text-xs break-all">{target.path}</span>
                  {!target.exists && (
                    <span className="text-muted-foreground block text-xs">技能目录不存在，分发会跳过</span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>

          <label className="flex items-center gap-2">
            <Checkbox
              checked={all}
              disabled={names === null || busy}
              onCheckedChange={(value) => {
                setAll(value === true);
                setReport(null);
              }}
            />
            <span className="text-sm">包含全部技能（{allSkillNames.length} 个）</span>
          </label>

          <p className="text-muted-foreground text-xs">范围：{scopeLabel || "未选择技能"}</p>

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
                  {report.dryRun ? "将新建" : "新建"} {report.created} · {report.dryRun ? "将改指" : "改指"}{" "}
                  {report.repointed} · 跳过 {report.skipped} · 冲突 {report.conflicts} · 失败 {report.failed}
                </span>
              </p>
              {report.conflicts > 0 && (
                <p className="text-warning text-xs">
                  冲突项保持原状：已有目录需先移走；指向其他工具的链接请回原工具处理。
                </p>
              )}
              {report.failed > 0 && <p className="text-destructive text-xs">标红的条目未完成，原因见该行说明。</p>}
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
                      <span className={cn("shrink-0", action.ok ? "text-muted-foreground" : "text-destructive")}>
                        {LINK_ACTION_LABELS[action.action] ?? action.action}
                        {action.message ? ` · ${action.message}` : ""}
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
          <Button type="button" variant="outline" disabled={busy || picked.length === 0} onClick={() => void preview()}>
            {busy && !report ? <Spinner size="xs" /> : null}
            预演
          </Button>
          <Button type="button" disabled={busy || !report || !report.dryRun} onClick={() => void execute()}>
            {busy && report ? <Spinner size="xs" /> : null}
            执行分发
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
