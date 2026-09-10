import { useState } from "react";
import { List } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { BypassEntryDto } from "@/lib/tauri-commands";

export function formatBypassPattern(pattern: string): string {
  const trimmed = pattern.trim();
  if (trimmed === "<local>") return "<local>（本地地址）";
  return trimmed;
}

export function parseProxyOverride(override: string): BypassEntryDto[] {
  return override
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((pattern) => ({ pattern, comment: "" }));
}

interface BypassRulesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  entries: BypassEntryDto[];
}

export function BypassRulesDialog({ open, onOpenChange, title, entries }: BypassRulesDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="compact">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>共 {entries.length} 条排除规则</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {entries.length === 0 ? (
            <p className="text-muted-foreground text-sm">暂无排除规则。</p>
          ) : (
            <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {entries.map((entry, index) => (
                <li key={`${entry.pattern}-${index}`} className="rounded-md border px-3 py-2 text-sm">
                  <code className="font-mono text-xs break-all">{formatBypassPattern(entry.pattern)}</code>
                  {entry.comment ? <p className="text-muted-foreground mt-1 text-xs">{entry.comment}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

interface BypassRulesDialogButtonProps {
  title: string;
  entries: BypassEntryDto[];
  /** 显示在图标旁的简短说明，例如「3 条排除规则」 */
  summary?: string;
  showSummary?: boolean;
}

export function BypassRulesDialogButton({
  title,
  entries,
  summary,
  showSummary = false,
}: BypassRulesDialogButtonProps) {
  const [open, setOpen] = useState(false);
  const count = entries.length;
  const summaryText = summary ?? `${count} 条排除规则`;

  if (count === 0) {
    return showSummary ? <span className="text-muted-foreground text-xs">{summaryText}</span> : null;
  }

  return (
    <>
      <div className="flex items-center gap-1">
        {showSummary ? <span className="text-muted-foreground text-xs">{summaryText}</span> : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          aria-label={`查看 ${title} 的排除规则`}
          title="查看排除规则"
          onClick={() => setOpen(true)}
        >
          <List className="h-4 w-4" />
        </Button>
      </div>
      <BypassRulesDialog open={open} onOpenChange={setOpen} title={title} entries={entries} />
    </>
  );
}
