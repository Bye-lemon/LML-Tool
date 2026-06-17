import { useCallback, useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { KEYBOARD_SHORTCUTS, formatShortcutKeys } from "@/lib/shortcuts";

interface KeyboardShortcutsHelpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function KeyboardShortcutsHelp({ open, onOpenChange }: KeyboardShortcutsHelpProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>键盘快捷键</DialogTitle>
          <DialogDescription>在应用内任意页面可用（输入框聚焦时部分快捷键不触发）。</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[min(60vh,420px)] space-y-2 overflow-y-auto pr-1">
          {KEYBOARD_SHORTCUTS.filter((s) => s.id !== "escape").map((shortcut) => (
            <li
              key={shortcut.id}
              className="flex items-center justify-between gap-4 rounded-md border px-3 py-2 text-sm"
            >
              <span className="text-muted-foreground">{shortcut.description}</span>
              <kbd className="shrink-0 rounded border bg-muted px-2 py-0.5 font-mono text-xs">
                {formatShortcutKeys(shortcut.keys)}
              </kbd>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function useKeyboardShortcuts(options: {
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onNavigateTool: (path: string) => void;
  onFocusHomeSearch?: () => void;
  routePath: string;
}) {
  const [helpOpen, setHelpOpen] = useState(false);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (helpOpen) {
          e.preventDefault();
          setHelpOpen(false);
        }
        return;
      }

      if (isEditableTarget(e.target) && e.key !== "Escape") {
        if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          /* allow ? in inputs only with modifier - skip */
        } else if (e.key !== "Escape") {
          return;
        }
      }

      const mod = e.ctrlKey || e.metaKey;

      if ((e.key === "?" && !mod) || (mod && e.key === "/")) {
        e.preventDefault();
        setHelpOpen((v) => !v);
        return;
      }

      if (mod && e.key === ",") {
        e.preventDefault();
        options.onOpenSettings();
        return;
      }

      if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        options.onToggleSidebar();
        return;
      }

      if (e.altKey && !mod) {
        const toolPaths: Record<string, string> = {
          h: "/home",
          "1": "/ec2",
          "2": "/net",
          "3": "/env",
          "4": "/nav",
          "5": "/pdf-viewer",
          "6": "/file-base64",
        };
        const path = toolPaths[e.key.toLowerCase()];
        if (path) {
          e.preventDefault();
          options.onNavigateTool(path);
        }
        return;
      }

      if (e.key === "/" && !mod && !e.altKey && options.routePath.startsWith("/home")) {
        e.preventDefault();
        options.onFocusHomeSearch?.();
      }
    },
    [helpOpen, options],
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  return { helpOpen, setHelpOpen };
}
