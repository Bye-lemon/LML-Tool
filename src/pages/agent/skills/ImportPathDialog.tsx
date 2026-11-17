import { useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import type { ImportReport } from "@/lib/skill-registry/api";
import { skillRegistryApi } from "@/lib/skill-registry/api";
import { queryErrorDescription } from "@/lib/feedback";
import { cn } from "@/lib/utils";

interface ImportPathDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

export function ImportPathDialog({ open, onOpenChange, onCompleted }: ImportPathDialogProps) {
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const canSubmit = source.trim().length > 0 && !busy && report === null;

  async function pickDirectory() {
    try {
      const picked = await openDialog({ directory: true, multiple: false, title: "选择技能目录" });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (path) setSource(path);
    } catch (failure) {
      setError(queryErrorDescription(failure));
    }
  }

  async function execute() {
    const trimmed = name.trim();
    setBusy(true);
    setError("");
    try {
      const result = await skillRegistryApi.importPath({
        source: source.trim(),
        name: trimmed ? trimmed : null,
        dryRun: false,
      });
      setReport(result);
      onCompleted();
    } catch (failure) {
      setError(queryErrorDescription(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={busy}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>导入本地</DialogTitle>
          <DialogDescription>
            源目录须含 SKILL.md，且不在技能仓库内。导入复制到 local/ 并登记 sources.json 与
            lock.json；仓库已有同名技能时不写入。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="import-path-source">本地目录路径</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="import-path-source"
                value={source}
                placeholder={"D:\\skills\\alpha"}
                disabled={busy || report !== null}
                onChange={(event) => setSource(event.target.value)}
                className="min-w-48 flex-1"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || report !== null}
                onClick={() => void pickDirectory()}
              >
                <FolderOpen className="size-4" />
                选择目录
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="import-path-name">名称</Label>
            <Input
              id="import-path-name"
              value={name}
              placeholder="省略取目录名"
              disabled={busy || report !== null}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}

          {report && (
            <div className="space-y-2">
              <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant={report.failed > 0 ? "warning" : "success"}>已执行</Badge>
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
          <Button type="button" disabled={!canSubmit} onClick={() => void execute()}>
            {busy ? <Spinner size="xs" /> : null}
            导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
