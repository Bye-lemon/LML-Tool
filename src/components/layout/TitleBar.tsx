import { useAppShortcut } from "@/hooks/useAppShortcut";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import appIcon from "../../../src-tauri/icons/icon.png";
import { WINDOW_DOCUMENT_EVENT } from "@/lib/window-document";
import { getRouteTitle } from "@/lib/routes";
import { TaskCenter } from "@/components/layout/TaskCenter";
import { TodoInbox } from "@/components/layout/TodoInbox";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { ShellIcon } from "@/components/ui/shell-icon";
import { cn } from "@/lib/utils";
import { isTauriRuntime } from "@/lib/tools";
import { installWindowChrome, showWindowSystemMenu } from "@/lib/windows-native";

const APP_TITLE = "英平的工具箱";

interface WindowControlProps {
  label: string;
  onClick: () => void;
  children: ReactNode;
  variant?: "default" | "close";
  nativeState?: { hovered: boolean; pressed: boolean };
}

function WindowControl({ label, onClick, children, variant = "default", nativeState }: WindowControlProps) {
  return (
    <button
      type="button"
      className={cn(
        "titlebar-control focus-windows text-muted-foreground hover:bg-muted hover:text-foreground flex h-full w-[46px] items-center justify-center transition-colors",
        variant === "close" && "hover:bg-destructive hover:text-destructive-foreground",
      )}
      aria-label={label}
      data-native-hovered={nativeState?.hovered || undefined}
      data-native-pressed={nativeState?.pressed || undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function TitleBar() {
  const tauri = isTauriRuntime();
  const { pathname } = useLocation();
  const pageTitle = getRouteTitle(pathname);
  const [documentTitle, setDocumentTitle] = useState<{ owner?: symbol; name: string }>({ name: "" });
  const [focused, setFocused] = useState(true);
  const [maximized, setMaximized] = useState(false);
  const [captionState, setCaptionState] = useState({ hovered: false, pressed: false });

  useEffect(() => {
    const onDocument = (event: Event) => {
      const value = (event as CustomEvent<{ owner: symbol; name: string; clear?: boolean }>).detail;
      setDocumentTitle((previous) =>
        value.clear && previous.owner !== value.owner ? previous : { owner: value.owner, name: value.name },
      );
    };
    window.addEventListener(WINDOW_DOCUMENT_EVENT, onDocument);
    return () => window.removeEventListener(WINDOW_DOCUMENT_EVENT, onDocument);
  }, []);

  const title = [documentTitle.name, pageTitle, APP_TITLE].filter(Boolean).join(" — ");
  useEffect(() => {
    document.title = title;
    if (tauri)
      void getCurrentWindow()
        .setTitle(title)
        .catch(() => {});
  }, [title, tauri]);

  useEffect(() => {
    if (!tauri) return;
    let disposed = false;
    let changed = false;
    const win = getCurrentWindow();
    const unlisten = win
      .onFocusChanged(({ payload }) => {
        changed = true;
        if (!disposed) setFocused(payload);
      })
      .catch(() => () => {});
    void win
      .isFocused()
      .then((value) => {
        if (!disposed && !changed) setFocused(value);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      void unlisten.then((off) => off()).catch(() => {});
    };
  }, [tauri]);

  useAppShortcut(
    "window-menu",
    (event) => {
      event.preventDefault();
      void showWindowSystemMenu();
    },
    { enabled: tauri, allowInputs: true, allowOverlays: true },
  );

  const syncMaximized = useCallback(() => {
    if (!tauri) return;
    return getCurrentWindow().isMaximized().then(setMaximized);
  }, [tauri]);

  useEffect(() => {
    if (!tauri) return;
    let disposed = false;
    const listener = listen<{ hovered: boolean; pressed: boolean }>("windows-caption-state", ({ payload }) => {
      if (!disposed) setCaptionState(payload);
    });
    void listener
      .then(() => {
        if (!disposed) return installWindowChrome();
      })
      .catch((error) => console.warn("Native caption integration unavailable", error));
    return () => {
      disposed = true;
      void listener.then((off) => off());
    };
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
    <header
      data-window-active={focused}
      className="titlebar bg-card flex h-[var(--shell-titlebar-h)] shrink-0 items-stretch border-b select-none"
    >
      <button
        type="button"
        className="titlebar-app-icon focus-windows flex w-9 shrink-0 items-center justify-center"
        aria-label="应用系统菜单"
        title="应用系统菜单（Alt+Space）"
        aria-keyshortcuts="Alt+Space"
        onClick={() => void showWindowSystemMenu()}
        onContextMenu={(event) => {
          event.preventDefault();
          void showWindowSystemMenu(true);
        }}
      >
        <img src={appIcon} alt="" className="size-4" draggable={false} />
      </button>
      {/* Tauri handles dragging and double-click maximization for this subtree. */}
      <div
        data-tauri-drag-region="deep"
        className="flex min-w-0 flex-1 items-center px-3"
        onContextMenu={(event) => {
          event.preventDefault();
          void showWindowSystemMenu(true);
        }}
      >
        <span className="titlebar-caption text-foreground/90 truncate text-xs font-medium tracking-tight" title={title}>
          {title}
        </span>
      </div>
      <TodoInbox />
      <TaskCenter />
      <div
        role="toolbar"
        aria-label="窗口控制"
        className="flex h-full shrink-0 items-stretch"
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            void showWindowSystemMenu();
          }
        }}
      >
        <WindowControl label="最小化" onClick={() => void win.minimize()}>
          <ShellIcon name="minimize" className="size-3" />
        </WindowControl>
        <WindowControl
          label={maximized ? "还原" : "最大化"}
          nativeState={captionState}
          onClick={() => void win.toggleMaximize()}
        >
          <ShellIcon name={maximized ? "restore" : "maximize"} className="size-3" />
        </WindowControl>
        <WindowControl label="关闭" variant="close" onClick={() => void win.close()}>
          <ShellIcon name="close" className="size-3" />
        </WindowControl>
      </div>
    </header>
  );
}
