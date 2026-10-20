import { Channel } from "@tauri-apps/api/core";
import { invokeCommand } from "@/lib/command-error";

export interface UpdateInfo {
  version: string;
  notes?: string;
}
export interface UpdateProgress {
  phase: "downloading" | "installing";
  downloaded: number;
  total?: number;
}
export interface UpdateChannelStatus {
  current_version: string;
  configured: boolean;
}
export function getUpdateChannelStatus() {
  return invokeCommand<UpdateChannelStatus>("get_update_channel_status");
}
export function checkAppUpdate() {
  return invokeCommand<UpdateInfo | null>("check_app_update");
}
export function installAppUpdate(version: string, onProgress: (progress: UpdateProgress) => void) {
  const channel = new Channel<UpdateProgress>();
  channel.onmessage = onProgress;
  return invokeCommand<void>("install_app_update", { version, onProgress: channel });
}
