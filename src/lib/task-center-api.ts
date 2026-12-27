import { Channel } from "@tauri-apps/api/core";
import type { ActivitySnapshot_Serialize as ActivitySnapshot } from "@/lib/generated/specta-bindings";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export function getTaskResourceReport() {
  return wrapSpecta(spectaCommands.taskResourceReport());
}
export function getTaskDiagnosticsStatus() {
  return wrapSpecta(spectaCommands.taskDiagnosticsStatus());
}
export function subscribeActivities(onUpdate: (activities: ActivitySnapshot[]) => void) {
  const channel = new Channel<ActivitySnapshot[]>();
  channel.onmessage = onUpdate;
  return wrapSpecta(spectaCommands.activitySubscribe(channel));
}
export function unsubscribeActivities(subscription: number) {
  return wrapSpecta(spectaCommands.activityUnsubscribe(subscription));
}
export function listActivities() {
  return wrapSpecta(spectaCommands.activityList());
}
export function cancelActivity(id: string) {
  return wrapSpectaVoid(spectaCommands.activityCancel(id));
}
