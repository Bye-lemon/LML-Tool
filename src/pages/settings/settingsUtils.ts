import type { GeneralSettingsPayload } from "@/types/settings";

export type { GeneralSettingsPayload };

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
      "ec2_reboot_instance",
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
