import { invokeCommand } from "@/lib/command-error";
import type { PortForwardDraft, PortForwardTunnel } from "@/types/port-forward";

export const PORT_FORWARD_EVENT = "port-forward-changed";

export function listPortForwards(): Promise<PortForwardTunnel[]> {
  return invokeCommand<PortForwardTunnel[]>("port_forward_list");
}

export function savePortForward(draft: PortForwardDraft): Promise<PortForwardTunnel> {
  return invokeCommand<PortForwardTunnel>("port_forward_save", { draft });
}

export function deletePortForward(id: string): Promise<void> {
  return invokeCommand<void>("port_forward_delete", { id });
}

export function startPortForward(id: string): Promise<void> {
  return invokeCommand<void>("port_forward_start", { id });
}

export function stopPortForward(id: string): Promise<void> {
  return invokeCommand<void>("port_forward_stop", { id });
}

export function keepPortForward(id: string): Promise<PortForwardTunnel> {
  return invokeCommand<PortForwardTunnel>("port_forward_keep", { id });
}
