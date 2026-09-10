import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useHotkeys } from "react-hotkeys-hook";
import { KEYBOARD_SHORTCUTS, formatShortcutKeys } from "@/lib/shortcuts";

interface KeyboardShortcutsHelpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function KeyboardShortcutsHelp({ open, onOpenChange }: KeyboardShortcutsHelpProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="compact">
        <DialogHeader>
          <DialogTitle>键盘快捷键</DialogTitle>
          <DialogDescription>在应用内任意页面可用（输入框聚焦时部分快捷键不触发）。</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="max-h-[min(60vh,420px)] space-y-2 overflow-y-auto pr-1">
            {KEYBOARD_SHORTCUTS.filter((s) => s.id !== "escape").map((shortcut) => (
              <li
                key={shortcut.id}
                className="flex items-center justify-between gap-4 rounded-md border px-3 py-2 text-sm"
              >
                <span className="text-muted-foreground">{shortcut.description}</span>
                <kbd className="bg-muted shrink-0 rounded border px-2 py-0.5 font-mono text-xs">
                  {formatShortcutKeys(shortcut.keys)}
                </kbd>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function isHelpHotkey(e: KeyboardEvent): boolean {
  if (e.code !== "Slash") return false;
  const ctrlOrMeta = e.ctrlKey || e.metaKey;
  if (ctrlOrMeta) return true;
  return e.shiftKey && !e.altKey;
}

function isFormFieldTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function useKeyboardShortcuts(options: {
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onNavigateTool: (path: string) => void;
  onFocusHomeSearch?: () => void;
  onOpenCommandPalette: () => void;
  routePath: string;
}) {
  const [helpOpen, setHelpOpen] = useState(false);

  useHotkeys(
    ["mod+k"],
    (e) => {
      e.preventDefault();
      options.onOpenCommandPalette();
    },
    { enableOnFormTags: ["INPUT", "TEXTAREA", "SELECT"], preventDefault: true },
    [options.onOpenCommandPalette],
  );

  useHotkeys("mod+comma", (e) => {
    e.preventDefault();
    options.onOpenSettings();
  });

  useHotkeys("mod+b", (e) => {
    e.preventDefault();
    options.onToggleSidebar();
  });

  // Single listener: shift+slash (?) and mod+slash (Ctrl+/) must not both fire on one keypress.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isHelpHotkey(e)) return;
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      if (!ctrlOrMeta && isFormFieldTarget(e.target)) return;

      e.preventDefault();
      e.stopPropagation();
      setHelpOpen((open) => !open);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useHotkeys("alt+h", (e) => {
    e.preventDefault();
    options.onNavigateTool("/home");
  });
  useHotkeys("alt+1", (e) => {
    e.preventDefault();
    options.onNavigateTool("/ec2");
  });
  useHotkeys("alt+2", (e) => {
    e.preventDefault();
    options.onNavigateTool("/net/proxy");
  });
  useHotkeys("alt+3", (e) => {
    e.preventDefault();
    options.onNavigateTool("/env");
  });
  useHotkeys("alt+4", (e) => {
    e.preventDefault();
    options.onNavigateTool("/nav");
  });
  useHotkeys("alt+5", (e) => {
    e.preventDefault();
    options.onNavigateTool("/pdf-viewer");
  });
  useHotkeys("alt+6", (e) => {
    e.preventDefault();
    options.onNavigateTool("/file-base64");
  });

  useHotkeys(
    "slash",
    (e) => {
      if (!options.routePath.startsWith("/home")) return;
      e.preventDefault();
      options.onFocusHomeSearch?.();
    },
    { enableOnFormTags: false },
    [options.routePath, options.onFocusHomeSearch],
  );

  const shortcutsHelp = <KeyboardShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} />;

  return { helpOpen, setHelpOpen, shortcutsHelp };
}
