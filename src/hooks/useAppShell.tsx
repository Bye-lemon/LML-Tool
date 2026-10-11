import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ensureHomePageAgentFromSettings,
  getHomePageAgentPanelVisible,
  isHomePageAgentDisposed,
  setHomePageAgentPanelVisible,
  subscribeHomePageAgentPanelVisible,
} from "@/app/page-agent";
import { setupTray } from "@/app/tray";
import { clearWebstackMirrorSyncTimer, setRefreshWebstackMirrorView } from "@/app/webstack";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { pathFromToolId, ROUTES, toolIdFromPath } from "@/lib/routes";
import { toolIdForNav } from "@/lib/nav-groups";
import { recordToolVisit } from "@/lib/toolbox-storage";
import { loadEnabledTools, loadSidebarExpanded, saveEnabledTools, saveSidebarExpanded, TOOLS } from "@/lib/tools";
import type { ModalsApi } from "@/types/modals";

export function useAppShell(modals: ModalsApi) {
  const navigate = useNavigate();
  const location = useLocation();
  const pageAgentBtnRef = useRef<HTMLButtonElement>(null);

  const activeTool = toolIdFromPath(location.pathname);
  const [sidebarExpanded, setSidebarExpanded] = useState(loadSidebarExpanded);
  const compactWindow = useMediaQuery("(max-width: 959px)");
  const pageAgentActive = useSyncExternalStore(subscribeHomePageAgentPanelVisible, getHomePageAgentPanelVisible);
  const [queryDevtoolsOpen, setQueryDevtoolsOpen] = useState(false);
  const [enabledToolIds, setEnabledToolIds] = useState<Set<string>>(() => {
    const loaded = loadEnabledTools();
    if (loaded !== null) return loaded;
    return new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));
  });

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void setupTray((path) => {
      if (!disposed) void navigate(path);
    })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => console.error("托盘导航监听失败", error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [navigate]);

  useEffect(() => {
    if (activeTool === "nav" && !location.pathname.startsWith("/nav")) {
      clearWebstackMirrorSyncTimer();
      setRefreshWebstackMirrorView(null);
    }
  }, [activeTool, location.pathname]);

  useEffect(() => {
    if (activeTool !== "settings" && activeTool !== "home" && !enabledToolIds.has(activeTool)) {
      navigate("/home", { replace: true });
    }
  }, [activeTool, enabledToolIds, navigate]);

  const switchTool = useCallback(
    (id: string) => {
      const toolId = toolIdForNav(id);
      recordToolVisit(toolId);
      if (location.pathname.startsWith("/nav") && toolId !== "nav") {
        clearWebstackMirrorSyncTimer();
        setRefreshWebstackMirrorView(null);
      }
      navigate(pathFromToolId(id));
    },
    [location.pathname, navigate],
  );

  const handleEnabledToolsChange = useCallback(
    (ids: Set<string>) => {
      setEnabledToolIds(new Set(ids));
      saveEnabledTools(ids);
      const current = toolIdFromPath(location.pathname);
      if (!ids.has(current) && current !== "home" && current !== "settings") {
        navigate("/home", { replace: true });
      }
    },
    [location.pathname, navigate],
  );

  const toggleSidebar = useCallback(() => {
    setSidebarExpanded((prev) => {
      const next = !prev;
      saveSidebarExpanded(next);
      return next;
    });
  }, []);

  const toggleQueryDevtools = useCallback(() => {
    setQueryDevtoolsOpen((prev) => !prev);
  }, []);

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
      } else {
        agent.panel?.show?.();
        setHomePageAgentPanelVisible(true);
      }
    } catch (e) {
      await modals.showAlert("页面自动化", String(e));
    } finally {
      if (btn) btn.disabled = false;
    }
  }, [modals]);

  const [commandOpen, setCommandOpen] = useState(false);

  const focusHomeSearch = useCallback(() => {
    document.getElementById("home-tool-search")?.focus();
  }, []);

  const { shortcutsHelp } = useKeyboardShortcuts({
    routePath: location.pathname,
    onToggleSidebar: toggleSidebar,
    onOpenSettings: () => navigate(ROUTES.settingsSection("general")),
    onNavigateTool: (path) => navigate(path),
    onFocusHomeSearch: focusHomeSearch,
    onOpenCommandPalette: () => setCommandOpen(true),
  });

  return {
    compactWindow,
    activeTool,
    sidebarExpanded,
    pageAgentActive,
    queryDevtoolsOpen,
    enabledToolIds,
    pageAgentBtnRef,
    settingsActive: activeTool === "settings",
    toggleSidebar,
    switchTool,
    handleEnabledToolsChange,
    togglePageAgent,
    toggleQueryDevtools,
    setQueryDevtoolsOpen,
    openSettings: () => navigate(ROUTES.settingsSection("general")),
    shortcutsHelp,
    commandOpen,
    setCommandOpen,
  };
}
