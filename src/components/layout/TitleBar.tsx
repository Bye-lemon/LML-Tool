import { useCallback, useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { isTauriRuntime } from "@/lib/tools";

const APP_TITLE = "英平的工具箱";

interface WindowControlProps {
  label: string;
  onClick: () => void;
  children: ReactNode;
  variant?: "default" | "close";
}

function WindowControl({ label, onClick, children, variant = "default" }: WindowControlProps) {
  return (
    <button
      type="button"
      className={cn(
        "titlebar-control text-muted-foreground hover:bg-muted hover:text-foreground flex h-full w-11 items-center justify-center transition-colors",
        variant === "close" && "hover:bg-destructive hover:text-destructive-foreground",
      )}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function TitleBar() {
  const tauri = isTauriRuntime();
  const [maximized, setMaximized] = useState(false);

  const syncMaximized = useCallback(async () => {
    if (!tauri) return;
    setMaximized(await getCurrentWindow().isMaximized());
  }, [tauri]);

  useEffect(() => {
    if (!tauri) return;
    document.documentElement.dataset.immersiveTitlebar = "";
    void syncMaximized();
    const win = getCurrentWindow();
    const unlistenPromise = win.onResized(() => {
      void syncMaximized();
    });
    return () => {
      delete document.documentElement.dataset.immersiveTitlebar;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [tauri, syncMaximized]);

  if (!tauri) return null;

  const win = getCurrentWindow();

  return (
    <header className="titlebar bg-card flex h-[var(--shell-titlebar-h)] shrink-0 items-stretch border-b select-none">
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center px-3"
        onDoubleClick={() => {
          void win.toggleMaximize();
        }}
      >
        <span className="text-foreground/90 truncate text-xs font-medium tracking-tight">{APP_TITLE}</span>
      </div>
      <div className="flex h-full shrink-0 items-stretch">
        <WindowControl label="最小化" onClick={() => void win.minimize()}>
          <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
        </WindowControl>
        <WindowControl label={maximized ? "还原" : "最大化"} onClick={() => void win.toggleMaximize()}>
          {maximized ? (
            <Copy className="h-3 w-3" strokeWidth={1.75} />
          ) : (
            <Square className="h-3 w-3" strokeWidth={1.75} />
          )}
        </WindowControl>
        <WindowControl label="关闭" variant="close" onClick={() => void win.close()}>
          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
        </WindowControl>
      </div>
    </header>
  );
}
