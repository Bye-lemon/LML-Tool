import { Channel } from "@tauri-apps/api/core";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export interface UpdateInfo {
  version: string;
  notes?: string;
}
export interface UpdateProgress {
  phase: "downloading" | "installing";
  downloaded: number;
  total?: number | null;
}
export interface UpdateChannelStatus {
  current_version: string;
  configured: boolean;
}
export function getUpdateChannelStatus() {
  return wrapSpecta(spectaCommands.getUpdateChannelStatus());
}
export function checkAppUpdate(): Promise<UpdateInfo | null> {
  return wrapSpecta(spectaCommands.checkAppUpdate()) as Promise<UpdateInfo | null>;
}
export function installAppUpdate(version: string, onProgress: (progress: UpdateProgress) => void) {
  const channel = new Channel<UpdateProgress>();
  channel.onmessage = onProgress;
  return wrapSpectaVoid(spectaCommands.installAppUpdate(version, channel));
}
