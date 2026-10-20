import { Channel } from "@tauri-apps/api/core";
import { invokeCommand } from "@/lib/command-error";
import type { TaskDiagnosticsStatus, TaskResourceReport, TaskSnapshot } from "@/lib/generated/ipc-types";

export function getTaskResourceReport() {
  return invokeCommand<TaskResourceReport>("task_resource_report");
}
export function getTaskDiagnosticsStatus() {
  return invokeCommand<TaskDiagnosticsStatus>("task_diagnostics_status");
}
export function subscribeNativeTasks(onUpdate: (tasks: TaskSnapshot[]) => void) {
  const channel = new Channel<TaskSnapshot[]>();
  channel.onmessage = onUpdate;
  return invokeCommand<number>("task_subscribe", { onUpdate: channel });
}
export function unsubscribeNativeTasks(subscription: number) {
  return invokeCommand<void>("task_unsubscribe", { subscription });
}
export function cancelNativeTask(id: number) {
  return invokeCommand<TaskSnapshot>("task_cancel", { id });
}
