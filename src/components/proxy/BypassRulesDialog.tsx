/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded exclusion-rule list is focusable for keyboard scrolling. */
import { useRef, useState } from "react";
import { List } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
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
  onCloseAutoFocus: (event: Event) => void;
  title: string;
  entries: BypassEntryDto[];
}

export function BypassRulesDialog({ open, onOpenChange, onCloseAutoFocus, title, entries }: BypassRulesDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="compact" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>共 {entries.length} 条排除规则</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {entries.length === 0 ? (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[112px]" />}
              title={STATE_COPY.empty.title}
              description="从代理设置里加入排除规则后会列在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          ) : (
            <div
              role="region"
              aria-label="排除规则列表，可键盘滚动"
              tabIndex={0}
              className="focus-windows max-h-64 overflow-y-auto pr-1"
            >
              <ul className="space-y-2">
                {entries.map((entry, index) => (
                  <li key={`${entry.pattern}-${index}`} className="rounded-md border px-3 py-2 text-sm">
                    <code className="font-mono text-xs break-all">{formatBypassPattern(entry.pattern)}</code>
                    {entry.comment ? <p className="text-muted-foreground mt-1 text-xs">{entry.comment}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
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
  const triggerRef = useRef<HTMLButtonElement>(null);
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
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label={`查看 ${title} 的排除规则`}
          onClick={() => setOpen(true)}
        >
          <List className="h-4 w-4" />
        </Button>
      </div>
      <BypassRulesDialog
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
        title={title}
        entries={entries}
      />
    </>
  );
}
