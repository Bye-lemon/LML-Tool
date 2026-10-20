import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAppShortcut } from "./useAppShortcut";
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

export function useKeyboardShortcuts(options: {
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onNavigateTool: (path: string) => void;
  onFocusHomeSearch?: () => void;
  onOpenCommandPalette: () => void;
  routePath: string;
}) {
  const [helpOpen, setHelpOpen] = useState(false);

  useAppShortcut(
    "command",
    (event) => {
      event.preventDefault();
      options.onOpenCommandPalette();
    },
    { allowInputs: true },
  );
  useAppShortcut("settings", (event) => {
    event.preventDefault();
    options.onOpenSettings();
  });
  useAppShortcut("sidebar", (event) => {
    event.preventDefault();
    options.onToggleSidebar();
  });
  const toggleHelp = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setHelpOpen((open) => !open);
  };
  useAppShortcut("help", toggleHelp, { capture: true, allowOverlays: helpOpen });
  useAppShortcut("help-ctrl", toggleHelp, { capture: true, allowInputs: true, allowOverlays: helpOpen });
  useAppShortcut("help-ctrl-shift", toggleHelp, { capture: true, allowInputs: true, allowOverlays: helpOpen });
  useAppShortcut("home", (event) => {
    event.preventDefault();
    options.onNavigateTool("/home");
  });
  useAppShortcut("ec2", (event) => {
    event.preventDefault();
    options.onNavigateTool("/ec2");
  });
  useAppShortcut("net", (event) => {
    event.preventDefault();
    options.onNavigateTool("/net/proxy");
  });
  useAppShortcut("env", (event) => {
    event.preventDefault();
    options.onNavigateTool("/env");
  });
  useAppShortcut("nav", (event) => {
    event.preventDefault();
    options.onNavigateTool("/nav");
  });
  useAppShortcut("pdf", (event) => {
    event.preventDefault();
    options.onNavigateTool("/pdf-viewer");
  });
  useAppShortcut("base64", (event) => {
    event.preventDefault();
    options.onNavigateTool("/file-base64");
  });
  useAppShortcut(
    "search",
    (event) => {
      event.preventDefault();
      options.onFocusHomeSearch?.();
    },
    { enabled: options.routePath.startsWith("/home") && !!options.onFocusHomeSearch },
  );

  const shortcutsHelp = <KeyboardShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} />;

  return { helpOpen, setHelpOpen, shortcutsHelp };
}
