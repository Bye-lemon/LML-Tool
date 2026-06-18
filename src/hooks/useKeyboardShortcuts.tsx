import { useCallback, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHotkeys } from "react-hotkeys-hook";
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
              <kbd className="bg-muted shrink-0 rounded border px-2 py-0.5 font-mono text-xs">
                {formatShortcutKeys(shortcut.keys)}
              </kbd>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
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

  const toggleHelp = useCallback(() => setHelpOpen((v) => !v), []);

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

  useHotkeys("shift+slash", toggleHelp, { enableOnFormTags: true });
  useHotkeys("mod+slash", toggleHelp);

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
    options.onNavigateTool("/net");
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

  useEffect(() => {
    if (!helpOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHelpOpen(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [helpOpen]);

  const shortcutsHelp = <KeyboardShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} />;

  return { helpOpen, setHelpOpen, shortcutsHelp };
}
