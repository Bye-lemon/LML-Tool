import { getThemeMode } from "@/lib/tools";
import { DEFAULT_WEBSTACK_MIRROR_URL } from "@/app/webstack.js";

export interface GeneralSettingsPayload {
  close_behavior?: string;
  autostart_enabled?: boolean;
  start_minimized?: boolean;
  theme_mode?: string;
  ui_skin?: string;
  mcp_enabled?: boolean;
  mcp_port?: number;
  mcp_tool_ids?: string[] | null;
  mcp_tools_ec2?: boolean;
  mcp_tools_network?: boolean;
  mcp_tools_proxy?: boolean;
  mcp_auth_token?: string | null;
  webstack_mirror_url?: string;
  webstack_sync_interval_minutes?: number;
}

export function defaultGeneralSettings(): GeneralSettingsPayload {
  return {
    close_behavior: "to_tray",
    autostart_enabled: false,
    start_minimized: false,
    theme_mode: getThemeMode(),
    mcp_enabled: false,
    mcp_port: 12806,
    mcp_tool_ids: null,
    mcp_tools_ec2: true,
    mcp_tools_network: true,
    mcp_tools_proxy: true,
    mcp_auth_token: null,
    webstack_mirror_url: DEFAULT_WEBSTACK_MIRROR_URL,
    webstack_sync_interval_minutes: 0,
  };
}

export function llmMaskKey(k: string): string {
  const s = String(k || "");
  if (!s.length) return "（未设置）";
  if (s.length <= 8) return "••••";
  return `••••${s.slice(-4)}`;
}

export function getDefaultMcpToolIdsFromLegacy(cfg: GeneralSettingsPayload): string[] {
  const ids: string[] = [];
  if (cfg.mcp_tools_ec2 !== false) {
    ids.push(
      "ec2_list_tenants",
      "ec2_list_instances",
      "ec2_start_instance",
      "ec2_stop_instance",
      "ec2_reboot_instance"
    );
  }
  if (cfg.mcp_tools_network !== false) {
    ids.push("network_list_interfaces", "network_list_profiles", "network_apply_profile");
  }
  if (cfg.mcp_tools_proxy !== false) {
    ids.push("proxy_list_profiles", "proxy_apply", "proxy_disable", "proxy_get_state");
  }
  return ids.length
    ? ids
    : [
        "ec2_list_tenants",
        "ec2_list_instances",
        "ec2_start_instance",
        "ec2_stop_instance",
        "ec2_reboot_instance",
        "network_list_interfaces",
        "network_list_profiles",
        "network_apply_profile",
        "proxy_list_profiles",
        "proxy_apply",
        "proxy_disable",
        "proxy_get_state",
      ];
}
