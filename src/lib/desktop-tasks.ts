import { Batcher } from "@tanstack/pacer/batcher";
import { getCurrentWindow, ProgressBarStatus } from "@tauri-apps/api/window";
import { isTauriRuntime } from "@/lib/tools-constants";
import { stageRecoveryTasks } from "@/lib/workspace-recovery";

export interface DesktopTask {
  state: "running" | "paused" | "error";
  progress?: number;
}
const tasks = new Map<string, DesktopTask>();
const progressBatch = new Batcher<undefined>(
  () => {
    if (!isTauriRuntime()) return;
    const summary = summarizeDesktopTasks([...tasks.values()]);
    pending = pending.then(() => getCurrentWindow().setProgressBar(summary)).catch(() => {});
  },
  { wait: 100 },
);
let pending = Promise.resolve();

export function summarizeDesktopTasks(values: DesktopTask[]) {
  if (!values.length) return { status: ProgressBarStatus.None };
  const status = values.some((task) => task.state === "error")
    ? ProgressBarStatus.Error
    : values.every((task) => task.state === "paused")
      ? ProgressBarStatus.Paused
      : values.some((task) => task.progress == null)
        ? ProgressBarStatus.Indeterminate
        : ProgressBarStatus.Normal;
  const measured = values.filter((task) => task.progress != null);
  const progress = measured.length
    ? Math.round(measured.reduce((sum, task) => sum + Math.max(0, Math.min(100, task.progress!)), 0) / measured.length)
    : 100;
  return { status, progress };
}

export function setDesktopTask(id: string, task: DesktopTask | null) {
  if (task) tasks.set(id, task);
  else tasks.delete(id);
  stageRecoveryTasks(
    [...tasks.entries()]
      .filter(([, value]) => value.state === "running" || value.state === "paused")
      .map(([key]) => key),
  );
  // Keep one pending signal and the first deadline even under continuous progress events.
  if (!progressBatch.store.state.isPending) progressBatch.addItem(undefined);
}
