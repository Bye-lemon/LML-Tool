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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import type { AddUpstreamReport } from "@/lib/skill-registry/api";
import { skillRegistryApi } from "@/lib/skill-registry/api";
import { queryErrorDescription } from "@/lib/feedback";
import { formatBytes } from "@/pages/agent/skills/labels";

interface AddUpstreamDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

export const UPSTREAM_LICENSE_CONFIRM = "我确认该技能的许可允许在本机安装";

function optional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function AddUpstreamDialog({ open, onOpenChange, onCompleted }: AddUpstreamDialogProps) {
  const [url, setUrl] = useState("");
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [license, setLicense] = useState("");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [report, setReport] = useState<AddUpstreamReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const canSubmit = url.trim().length > 0 && confirmed && !busy && report === null;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const result = await skillRegistryApi.addUpstream({
        url: url.trim(),
        path: optional(path),
        name: optional(name),
        license: optional(license),
        reference: optional(reference),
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
          <DialogTitle>添加上游</DialogTitle>
          <DialogDescription>
            仓库地址支持 owner/repo、https 与 git@ 三种写法，子路径省略表示仓库根。技能复制到 vendor/ 并登记
            sources.json 与 lock.json；仓库已有同名技能时不写入。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="upstream-url">仓库地址</Label>
            <Input
              id="upstream-url"
              value={url}
              placeholder="owner/repo"
              disabled={busy || report !== null}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="upstream-path">子路径</Label>
              <Input
                id="upstream-path"
                value={path}
                placeholder="skills/alpha"
                disabled={busy || report !== null}
                onChange={(event) => setPath(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="upstream-name">名称</Label>
              <Input
                id="upstream-name"
                value={name}
                placeholder="省略取末段目录名"
                disabled={busy || report !== null}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="upstream-license">许可</Label>
              <Input
                id="upstream-license"
                value={license}
                placeholder="省略记「见上游仓库」"
                disabled={busy || report !== null}
                onChange={(event) => setLicense(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="upstream-ref">ref</Label>
              <Input
                id="upstream-ref"
                value={reference}
                placeholder="省略用默认分支"
                disabled={busy || report !== null}
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2">
            <Checkbox
              checked={confirmed}
              disabled={busy || report !== null}
              onCheckedChange={(value) => setConfirmed(value === true)}
            />
            <span className="text-sm">{UPSTREAM_LICENSE_CONFIRM}</span>
          </label>

          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}

          {report && (
            <div role="status" className="space-y-1 rounded-md border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success">已添加</Badge>
                <span className="text-sm font-medium">{report.name}</span>
                <span className="text-muted-foreground font-mono">{report.upstreamRef}</span>
              </div>
              <p className="text-muted-foreground break-all">{report.url}</p>
              <p className="text-muted-foreground break-all">
                子路径 <span className="font-mono">{report.path}</span> · {report.files} 个文件 ·{" "}
                {formatBytes(report.bytes)}
              </p>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {report ? "关闭" : "取消"}
          </Button>
          <Button type="button" disabled={!canSubmit} onClick={() => void submit()}>
            {busy ? <Spinner size="xs" /> : null}
            添加上游
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
