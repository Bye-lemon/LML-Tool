export interface PortListenerDto {
  protocol: string;
  local_address: string;
  port: number;
  pid: number;
  process_name: string;
  state: string;
  category?: string | null;
  service_name?: string | null;
  risk_level?: "none" | "info" | "warning" | "critical" | null;
  risk_reason?: string | null;
}

export interface PortLookupDto {
  port: number;
  in_use: boolean;
  listeners: PortListenerDto[];
}

export interface KillProcessResultDto {
  success: boolean;
  pid: number;
  message: string;
}

export interface KillProcessPreviewDto {
  confirm_token: string;
  pid: number;
  executable_path: string;
  started_at: string;
  listeners: PortListenerDto[];
}
