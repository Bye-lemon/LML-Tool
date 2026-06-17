export interface GeneralSettingsPayload {
  close_behavior?: string;
  autostart_enabled?: boolean;
  start_minimized?: boolean;
  theme_mode?: string;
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
