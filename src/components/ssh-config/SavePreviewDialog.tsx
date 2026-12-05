import { useMemo } from "react";
import { AlertTriangle } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { buildSshDiffPreview } from "@/lib/ssh-config";
import { cn } from "@/lib/utils";

interface SavePreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  path: string;
  backupDirectory: string;
  before: string;
  after: string;
  beforeHosts: number;
  afterHosts: number;
  issueCount: number;
  conflict: boolean;
  saving: boolean;
  reloading?: boolean;
  onSave: (force: boolean) => void;
  onReload: () => void;
}

export function SavePreviewDialog({
  open,
  onOpenChange,
  path,
  backupDirectory,
  before,
  after,
  beforeHosts,
  afterHosts,
  issueCount,
  conflict,
  saving,
  reloading = false,
  onSave,
  onReload,
}: SavePreviewDialogProps) {
  const busy = saving || reloading;
  const preview = useMemo(() => {
    if (!open) return null;
    if (before.length + after.length > 300_000) return null;
    return buildSshDiffPreview(before, after);
  }, [open, before, after]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={busy}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>{conflict ? "配置文件已被外部修改" : "保存 SSH 配置"}</DialogTitle>
          <DialogDescription className="break-all">{path}</DialogDescription>
        </DialogHeader>

        <DialogBody>
          {conflict ? (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>磁盘上的文件已经变化</AlertTitle>
              <AlertDescription>
                重新加载会丢弃当前修改；覆盖保存会以当前内容替换磁盘文件。两种情况都会先备份现有文件。
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>
              主机 {beforeHosts} → {afterHosts}
            </span>
            {preview ? (
              <span>
                新增 {preview.added} 行 · 删除 {preview.removed} 行
              </span>
            ) : (
              <span>内容较大，未生成行级预览。</span>
            )}
            {issueCount > 0 && <span>配置检查有 {issueCount} 条提示</span>}
          </div>

          {preview ? (
            <div className="bg-muted/30 max-h-72 overflow-auto rounded-lg border p-2 font-mono text-xs">
              {preview.lines.map((line, index) => (
                <div
                  key={index}
                  className={cn(
                    "break-all whitespace-pre-wrap",
                    line.kind === "add" && "bg-success-surface/60 text-success",
                    line.kind === "remove" && "bg-destructive-surface/60 text-destructive",
                    line.kind === "context" && "text-muted-foreground",
                  )}
                >
                  <span className="inline-block w-4 shrink-0 select-none">
                    {line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}
                  </span>
                  {line.text || " "}
                </div>
              ))}
              {preview.truncated && <p className="text-muted-foreground p-1">仅显示前 400 行变更。</p>}
            </div>
          ) : null}

          <p className="text-muted-foreground text-xs break-all">保存前备份到 {backupDirectory}</p>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          {conflict ? (
            <>
              <Button type="button" variant="outline" onClick={onReload} disabled={busy}>
                {reloading ? "正在重新加载…" : "重新加载"}
              </Button>
              <Button type="button" variant="destructive" onClick={() => onSave(true)} disabled={busy}>
                {saving ? "正在保存…" : "覆盖保存"}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => onSave(false)} disabled={busy}>
              {saving ? "正在保存…" : "保存"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
