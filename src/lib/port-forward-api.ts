import type { PortForwardDraft, PortForwardTunnel } from "@/types/port-forward";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export const PORT_FORWARD_EVENT = "port-forward-changed";

export function listPortForwards(): Promise<PortForwardTunnel[]> {
  return wrapSpecta(spectaCommands.portForwardList()) as Promise<PortForwardTunnel[]>;
}

export function savePortForward(draft: PortForwardDraft): Promise<PortForwardTunnel> {
  return wrapSpecta(spectaCommands.portForwardSave(draft)) as Promise<PortForwardTunnel>;
}

export function deletePortForward(id: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.portForwardDelete(id));
}

export function startPortForward(id: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.portForwardStart(id));
}

export function stopPortForward(id: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.portForwardStop(id));
}

export function keepPortForward(id: string): Promise<PortForwardTunnel> {
  return wrapSpecta(spectaCommands.portForwardKeep(id)) as Promise<PortForwardTunnel>;
}
