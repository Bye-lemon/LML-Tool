import { setDesktopTask } from "@/lib/desktop-tasks";

export interface ImageGenSubmission {
  mode: "generate" | "edit";
  serviceId: string;
  serviceLabel: string;
  model: string;
  prompt: string;
  quality: string;
  aspectRatio: string;
  count: number;
  background: string;
  outputFormat: string;
  imagePaths: string[];
  maskPath: string | null;
  maskStrokeCount: number;
}

export interface ImageGenTask {
  id: number;
  submission: ImageGenSubmission;
  state: "preparing" | "running" | "succeeded" | "failed";
  startedAt: number;
  finishedAt: number | null;
  resultCount: number | null;
  error: string | null;
}

export function isImageGenTaskRunning(task: ImageGenTask | null) {
  return task?.state === "preparing" || task?.state === "running";
}

/** One active request and its latest outcome, shared across route unmounts. No queue or persisted history. */
export function createImageGenTaskStore(
  now: () => number = Date.now,
  onRunningChange: (running: boolean) => void = () => {},
) {
  let task: ImageGenTask | null = null;
  let nextId = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => task,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(submission: ImageGenSubmission) {
      if (isImageGenTaskRunning(task)) throw new Error("已有生图任务正在运行，请等待完成。");
      const id = ++nextId;
      task = {
        id,
        submission: structuredClone(submission),
        state: submission.mode === "edit" ? "preparing" : "running",
        startedAt: now(),
        finishedAt: null,
        resultCount: null,
        error: null,
      };
      onRunningChange(true);
      emit();
      return id;
    },
    markRunning(id: number) {
      if (!task || task.id !== id || !isImageGenTaskRunning(task)) return;
      task = { ...task, state: "running" };
      emit();
    },
    succeed(id: number, resultCount: number) {
      if (!task || task.id !== id || !isImageGenTaskRunning(task)) return;
      task = { ...task, state: "succeeded", finishedAt: now(), resultCount };
      onRunningChange(false);
      emit();
    },
    fail(id: number, cause: unknown) {
      if (!task || task.id !== id || !isImageGenTaskRunning(task)) return;
      task = {
        ...task,
        state: "failed",
        finishedAt: now(),
        error: cause instanceof Error ? cause.message : String(cause),
      };
      onRunningChange(false);
      emit();
    },
  };
}

export const imageGenTaskStore = createImageGenTaskStore(Date.now, (running) => {
  setDesktopTask("image-gen-request", running ? { state: "running" } : null);
});
