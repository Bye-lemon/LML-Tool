// Isolated UI fixture: all IPC is mocked; no real configuration or files can be changed.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { createHashRouter, RouterProvider, Outlet, Link } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OverlayHost } from "@ui-sdk/react/overlays";
import { ThemeProvider } from "../../src/components/theme-provider";
import { TooltipProvider } from "../../src/components/ui/tooltip";
import { ConfirmProvider } from "../../src/components/layout/ConfirmProvider";
import { UnsavedChangesProvider } from "../../src/components/settings/UnsavedChangesProvider";
import SettingsPage from "../../src/pages/settings/SettingsPage";
import { SETTINGS_SECTIONS } from "../../src/pages/settings/settingsConstants";
import EnvPage from "../../src/pages/EnvPage";
import NavPage from "../../src/pages/NavPage";
import NetworkPage from "../../src/pages/net/NetworkPage";
import ToolConfigLayout from "../../src/components/layout/ToolConfigLayout";
import ToolConfigPage from "../../src/pages/ToolConfigPage";
import { TOOLS } from "../../src/lib/tools";
import "../../src/index.css";
let general: Record<string, unknown> = {
  close_behavior: "to_tray",
  autostart_enabled: false,
  start_minimized: false,
  mcp_enabled: false,
  mcp_port: 12806,
  webstack_mirror_url: "https://example.com/navigation.yaml",
  webstack_sync_interval_minutes: 0,
};
let llm: Record<string, unknown> = { base_url: "", api_key: "", model: "" };
const config: Record<string, string> = {};
mockIPC((command, args) => {
  const payload = args as Record<string, unknown> | undefined;
  if (command === "get_general_settings") return general;
  if (command === "load_nav_config") return [];
  if (command === "load_env_config") return { managers: [] };
  if (command === "get_env_states") return [];
  if (command === "update_general_settings") {
    general = { ...general, ...(payload?.cfg as object) };
    return;
  }
  if (command === "get_llm_settings") return llm;
  if (command === "save_llm_settings") {
    llm = { ...(payload?.cfg as object) };
    return;
  }
  if (command === "plugin:autostart|is_enabled") return false;
  if (
    command === "get_mcp_tool_categories" ||
    command === "get_skill_integration_targets" ||
    command === "get_integration_targets" ||
    command === "list_config_backup_sections"
  )
    return [];
  if (command === "get_network_proxy") return { mode: "system", address: "" };
  if (command === "get_nlp_cache_settings") return { directory: "C:\\Preview\\nlp-cache" };
  if (command === "get_config_dir") return "C:\\Preview";
  if (command === "read_config_file") return config[String(payload?.name)] ?? "";
  if (command === "write_config_file") {
    config[String(payload?.name)] = String(payload?.content);
    return;
  }
  if (command === "get_update_channel_status") return { current_version: "0.3.0", configured: false };
  throw new Error("Isolated preview: this operation is unavailable");
});
function Root() {
  const [ids, setIds] = useState(new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id)));
  return (
    <TooltipProvider>
      <ConfirmProvider>
        <UnsavedChangesProvider>
          <nav className="flex gap-4 border-b p-3 text-sm">
            <Link to="/settings/general">设置预览</Link>
            <Link to="/env/projects">环境变量管理</Link>
            <Link to="/nav/sync">导航同步</Link>
          </nav>
          <Outlet context={{ enabledToolIds: ids, onChangeEnabledTools: setIds }} />
          <OverlayHost />
        </UnsavedChangesProvider>
      </ConfirmProvider>
    </TooltipProvider>
  );
}
const router = createHashRouter([
  {
    element: <Root />,
    children: [
      { path: "/net/interface", element: <NetworkPage />, children: [{ path: "manage", element: null }] },
      {
        path: "/ec2",
        element: <ToolConfigLayout tool="ec2" />,
        children: [{ path: "manage", element: <ToolConfigPage featureId="ec2" embedded /> }],
      },
      {
        path: "/net/proxy",
        element: <ToolConfigLayout tool="proxy" />,
        children: [{ path: "manage", element: <ToolConfigPage featureId="proxy" embedded /> }],
      },
      ...SETTINGS_SECTIONS.map((section) => ({
        path: `/settings/${section.id}`,
        element: <SettingsPage activeSection={section.id} />,
      })),
      {
        path: "/env",
        element: <EnvPage />,
        children: [
          { path: "projects", element: null },
          { path: "profiles", element: null },
        ],
      },
      {
        path: "/nav",
        element: <NavPage />,
        children: [
          { path: "manage", element: null },
          { path: "sync", element: null },
        ],
      },
    ],
  },
]);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ThemeProvider>
      <RouterProvider router={router} />
    </ThemeProvider>
  </QueryClientProvider>,
);
