import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";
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
export function capturePortMonitorSnapshot(): Promise<PortMonitorSnapshot> {
  return wrapSpecta(spectaCommands.capturePortMonitorSnapshot());
}
