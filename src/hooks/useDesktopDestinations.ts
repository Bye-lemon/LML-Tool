import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { getPinnedToolIds, getRecentTools, recordToolVisit, PINNED_TOOLS_CHANGED } from "@/lib/toolbox-storage";
import { pathFromToolId, toolIdFromPath } from "@/lib/routes";
import { isTauriRuntime, TOOLS } from "@/lib/tools";

export function useDesktopDestinations() {
  const { pathname } = useLocation();
  useEffect(() => {
    recordToolVisit(toolIdFromPath(pathname));
    if (!isTauriRuntime()) return;
    const sync = () => {
      const ids = [...new Set([...getPinnedToolIds(), ...getRecentTools().map((entry) => entry.id)])];
      const entries = ids
        .map((id) => TOOLS.find((tool) => tool.id === id))
        .filter((tool) => !!tool)
        .slice(0, 6)
        .map((tool) => ({ label: tool.label, route: pathFromToolId(tool.id) }));
      void invoke("sync_desktop_destinations", { entries }).catch(() => {});
    };
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(sync, 1000);
    };
    schedule();
    window.addEventListener(PINNED_TOOLS_CHANGED, schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(PINNED_TOOLS_CHANGED, schedule);
    };
  }, [pathname]);
}
