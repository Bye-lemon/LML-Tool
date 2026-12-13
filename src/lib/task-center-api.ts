import { Channel } from "@tauri-apps/api/core";
import { invokeCommand } from "@/lib/command-error";
import type { ActivitySnapshot, TaskDiagnosticsStatus, TaskResourceReport } from "@/lib/generated/ipc-types";

export function getTaskResourceReport() {
  return invokeCommand<TaskResourceReport>("task_resource_report");
}
export function getTaskDiagnosticsStatus() {
  return invokeCommand<TaskDiagnosticsStatus>("task_diagnostics_status");
}
export function subscribeActivities(onUpdate: (activities: ActivitySnapshot[]) => void) {
  const channel = new Channel<ActivitySnapshot[]>();
  channel.onmessage = onUpdate;
  return invokeCommand<number>("activity_subscribe", { onUpdate: channel });
}
export function unsubscribeActivities(subscription: number) {
  return invokeCommand<void>("activity_unsubscribe", { subscription });
}
export function listActivities() {
  return invokeCommand<ActivitySnapshot[]>("activity_list");
}
export function cancelActivity(id: string) {
  return invokeCommand<void>("activity_cancel", { id });
}
