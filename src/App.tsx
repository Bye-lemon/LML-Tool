import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Toaster } from "sonner";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { ConfirmProvider, useModals } from "@/components/layout/ConfirmProvider";
import {
  CONFIG_FEATURE_TO_TOOL_IDS,
  LML_CONFIG_CHANGED_EVENT,
  SKIN_KEY,
  TOOLS,
  applyTheme,
  applyUiSkin,
  getTheme,
  getThemeMode,
  getUiSkin,
  initTheme,
  isTauriRuntime,
  loadEnabledTools,
  loadSidebarExpanded,
  saveEnabledTools,
  saveSidebarExpanded,
  setThemeMode,
  setUiSkin,
} from "@/lib/tools";
import { setupTray } from "@/app/tray.js";
import {
  setPageAgentToggleBtnRef,
  syncPageAgentToggleButton,
  ensureHomePageAgentFromSettings,
  isHomePageAgentDisposed,
  getHomePageAgentPanelVisible,
  setHomePageAgentPanelVisible,
} from "@/app/page-agent.js";
import {
  clearWebstackMirrorSyncTimer,
  setRefreshWebstackMirrorView,
  LML_WEBSTACK_MIRROR_UPDATED,
} from "@/app/webstack.js";

const HomePage = lazy(() => import("@/pages/HomePage"));
const Ec2Page = lazy(() => import("@/pages/Ec2Page"));
const NetPage = lazy(() => import("@/pages/NetPage"));
const EnvPage = lazy(() => import("@/pages/EnvPage"));
const NavPage = lazy(() => import("@/pages/NavPage"));
const PdfViewerPage = lazy(() => import("@/pages/PdfViewerPage"));
const SettingsPage = lazy(() => import("@/pages/settings/SettingsPage"));

function PageLoader() {
  return (
    <div className="flex items-center justify-center p-12 text-muted-foreground">
      <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      加载中…
    </div>
  );
}

function AppInner() {
  const modals = useModals();
  const pageAgentBtnRef = useRef<HTMLButtonElement>(null);
  const [activeTool, setActiveTool] = useState("home");
  const [sidebarExpanded, setSidebarExpanded] = useState(loadSidebarExpanded);
  const [pageAgentActive, setPageAgentActive] = useState(false);
  const [refreshKeys, setRefreshKeys] = useState<Record<string, number>>({});
  const [enabledToolIds, setEnabledToolIds] = useState<Set<string>>(() => {
    const loaded = loadEnabledTools();
    if (loaded && loaded.size > 0) return loaded;
    return new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));
  });

  useEffect(() => {
    setPageAgentToggleBtnRef(pageAgentBtnRef.current);
    syncPageAgentToggleButton();
  }, [sidebarExpanded]);

  useEffect(() => {
    if (isTauriRuntime()) {
      invoke<{ theme_mode?: string; ui_skin?: string }>("get_general_settings")
        .then((cfg) => {
          if (getThemeMode() === "system") {
            const mode = cfg?.theme_mode;
            if (mode === "light" || mode === "dark" || mode === "system") {
              const resolved = setThemeMode(mode as "light" | "dark" | "system");
              document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
            }
          }
          const skin = cfg?.ui_skin;
          if (typeof skin === "string" && skin && !localStorage.getItem(SKIN_KEY)) {
            const applied = setUiSkin(skin);
            document.dispatchEvent(new CustomEvent("lml-skin-change", { detail: { skin: applied } }));
          }
        })
        .catch(() => {});
    }

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystem = () => {
      if (getThemeMode() !== "system") return;
      const resolved = getTheme();
      applyTheme(resolved);
      document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
    };
    mq.addEventListener("change", onSystem);
    setTimeout(() => setupTray().catch(() => {}), 100);
    return () => mq.removeEventListener("change", onSystem);
  }, []);

  useEffect(() => {
    const onConfigChanged = (e: Event) => {
      const fid = (e as CustomEvent<{ featureId?: string }>).detail?.featureId;
      if (!fid) return;
      const ids = CONFIG_FEATURE_TO_TOOL_IDS[fid];
      if (!ids?.length) return;
      setRefreshKeys((k) => {
        const next = { ...k };
        for (const id of ids) next[id] = (next[id] ?? 0) + 1;
        return next;
      });
    };
    document.addEventListener(LML_CONFIG_CHANGED_EVENT, onConfigChanged);
    return () => document.removeEventListener(LML_CONFIG_CHANGED_EVENT, onConfigChanged);
  }, []);

  const switchTool = useCallback(
    (id: string) => {
      if (activeTool === "nav" && id !== "nav") {
        clearWebstackMirrorSyncTimer();
        setRefreshWebstackMirrorView(null);
      }
      setActiveTool(id);
    },
    [activeTool]
  );

  const handleEnabledToolsChange = useCallback(
    (ids: Set<string>) => {
      setEnabledToolIds(new Set(ids));
      saveEnabledTools(ids);
      if (!ids.has(activeTool) && activeTool !== "home" && activeTool !== "settings") {
        setActiveTool("home");
      }
    },
    [activeTool]
  );

  const togglePageAgent = useCallback(async () => {
    if (isHomePageAgentDisposed()) setHomePageAgentPanelVisible(false);
    const btn = pageAgentBtnRef.current;
    if (btn) btn.disabled = true;
    try {
      const res = await ensureHomePageAgentFromSettings();
      if (!res.ok) {
        await modals.showAlert("页面自动化", res.message);
        return;
      }
      const { agent } = res;
      if (getHomePageAgentPanelVisible()) {
        agent.panel?.hide?.();
        setHomePageAgentPanelVisible(false);
        setPageAgentActive(false);
      } else {
        agent.panel?.show?.();
        setHomePageAgentPanelVisible(true);
        setPageAgentActive(true);
      }
    } catch (e) {
      await modals.showAlert("页面自动化", String(e));
    } finally {
      if (btn) btn.disabled = false;
      syncPageAgentToggleButton();
    }
  }, [modals]);

  const settingsActive = activeTool === "settings";

  const renderPage = () => {
    const key = refreshKeys[activeTool] ?? 0;
    switch (activeTool) {
      case "home":
        return <HomePage enabledToolIds={enabledToolIds} onOpenTool={switchTool} />;
      case "ec2":
        return <Ec2Page key={key} />;
      case "net":
        return <NetPage key={key} />;
      case "env":
        return <EnvPage key={key} />;
      case "nav":
        return <NavPage key={key} />;
      case "pdf-viewer":
        return <PdfViewerPage key={key} />;
      case "settings":
        return <SettingsPage enabledToolIds={enabledToolIds} onChangeEnabledTools={handleEnabledToolsChange} />;
      default:
        return <HomePage enabledToolIds={enabledToolIds} onOpenTool={switchTool} />;
    }
  };

  return (
    <div className="flex min-h-dvh bg-background">
      <AppSidebar
        activeTool={activeTool}
        expanded={sidebarExpanded}
        enabledToolIds={enabledToolIds}
        settingsActive={settingsActive}
        pageAgentActive={pageAgentActive}
        pageAgentBtnRef={pageAgentBtnRef}
        onToggleExpand={() => {
          const next = !sidebarExpanded;
          setSidebarExpanded(next);
          saveSidebarExpanded(next);
        }}
        onSelectTool={switchTool}
        onOpenSettings={() => setActiveTool("settings")}
        onTogglePageAgent={togglePageAgent}
      />
      <main className="min-h-dvh flex-1 overflow-auto">
        <Suspense fallback={<PageLoader />}>{renderPage()}</Suspense>
      </main>
      <Toaster richColors position="top-center" />
    </div>
  );
}

export default function App() {
  useEffect(() => {
    initTheme();
  }, []);

  return (
    <ConfirmProvider>
      <AppInner />
    </ConfirmProvider>
  );
}
