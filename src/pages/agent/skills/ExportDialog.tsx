import { useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Search } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import type { SkillInfo } from "@/lib/skill-registry/api";
import { skillRegistryApi } from "@/lib/skill-registry/api";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { CLASS_LABELS, formatBytes } from "@/pages/agent/skills/labels";

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  skills: SkillInfo[];
}

export function ExportDialog({ open, onOpenChange, skills }: ExportDialogProps) {
  const [picked, setPicked] = useState<string[]>(() => skills.map((skill) => skill.name));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const term = query.trim().toLowerCase();
  const visible = skills.filter(
    (skill) => !term || `${skill.name} ${skill.description ?? ""}`.toLowerCase().includes(term),
  );

  function toggle(name: string, next: boolean) {
    setPicked((current) => (next ? [...current, name] : current.filter((item) => item !== name)));
  }

  async function save() {
    setBusy(true);
    try {
      const destination = await saveDialog({
        defaultPath: `skills-registry-${new Date().toISOString().slice(0, 10)}.tar.gz`,
        filters: [{ name: "压缩包", extensions: ["gz", "tgz"] }],
      });
      if (!destination) return;
      const result = await skillRegistryApi.exportSkills(picked, destination);
      notifyOperationSuccess(`已导出 ${result.count} 个技能`, `${result.path} · ${formatBytes(result.bytes)}`);
      onOpenChange(false);
    } catch (failure) {
      notifyOperationError("导出失败", failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={busy}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>导出技能</DialogTitle>
          <DialogDescription>归档保留 own、vendor、local 层级，技能内容原样打包。</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
              <Input
                aria-label="搜索技能"
                placeholder="名称或描述"
                value={query}
                disabled={busy}
                onChange={(event) => setQuery(event.target.value)}
                className="pl-9"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setPicked(skills.map((skill) => skill.name))}
            >
              全选
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setPicked([])}>
              清空
            </Button>
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto overscroll-contain rounded-md border p-2">
            {visible.length > 0 ? (
              visible.map((skill) => (
                <label
                  key={skill.name}
                  className="hover:bg-muted/40 flex cursor-pointer items-center gap-2 rounded px-2 py-1"
                >
                  <Checkbox
                    checked={picked.includes(skill.name)}
                    disabled={busy}
                    onCheckedChange={(value) => toggle(skill.name, value === true)}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{skill.name}</span>
                  <Badge variant="outline">{CLASS_LABELS[skill.class]}</Badge>
                  <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                    {formatBytes(skill.bytes)}
                  </span>
                </label>
              ))
            ) : (
              <p className="text-muted-foreground py-6 text-center text-xs">没有匹配的技能。</p>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" disabled={busy || picked.length === 0} onClick={() => void save()}>
            {busy ? <Spinner size="xs" /> : null}
            导出 {picked.length} 个技能
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
