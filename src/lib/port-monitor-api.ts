import { invoke } from "@tauri-apps/api/core";
export interface PortObservation {
  protocol: "TCP" | "UDP";
  address: string;
  port: number;
  pid: number;
  process_name: string | null;
  owner_id: string | null;
  executable_path: string | null;
}
export interface PortMonitorSnapshot {
  captured_at: string;
  listeners: PortObservation[];
}
export function capturePortMonitorSnapshot() {
  return invoke<PortMonitorSnapshot>("capture_port_monitor_snapshot");
}
