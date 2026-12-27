import type { ImageGenRequestDto, ImageEditRequestDto } from "@/lib/tauri-commands";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";
export type QueuedImageRequest =
  { mode: "generate"; request: ImageGenRequestDto } | { mode: "edit"; request: ImageEditRequestDto };
export interface QueuedImageTask {
  id: string;
  request: QueuedImageRequest;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  error: string | null;
  retry_of: string | null;
  results: { path: string; output_format: string; revised_prompt: string | null }[];
}
export const listImageGenTasks = (): Promise<QueuedImageTask[]> =>
  wrapSpecta(spectaCommands.listImageGenTasks()) as Promise<QueuedImageTask[]>;
export const enqueueImageGenTask = (
  id: string,
  request: QueuedImageRequest,
  retryOf: string | null = null,
): Promise<QueuedImageTask> =>
  wrapSpecta(spectaCommands.enqueueImageGenTask(id, request, retryOf)) as Promise<QueuedImageTask>;
export const cancelImageGenTask = (id: string) => wrapSpectaVoid(spectaCommands.cancelImageGenTask(id));
export const readImageGenTaskResults = (id: string) => wrapSpecta(spectaCommands.readImageGenTaskResults(id));
export const listImageGenFavorites = () => wrapSpecta(spectaCommands.listImageGenFavorites());
export const setImageGenFavorite = (id: string, path: string, value: boolean) =>
  wrapSpectaVoid(spectaCommands.setImageGenFavorite(id, path, value));
export const readImageGenThumbnail = (id: string, path: string) =>
  wrapSpecta(spectaCommands.readImageGenThumbnail(id, path));
export interface ImageDeletePlan {
  id: string;
  result_path: string | null;
  remove_history: boolean;
  image_count: number;
  files: { path: string; bytes: number }[];
  revision: string;
}
export interface ImageDeleteOutcome {
  task: QueuedImageTask | null;
  warning: string | null;
}
export const planImageGenDeletion = (id: string, resultPath: string | null = null) =>
  wrapSpecta(spectaCommands.planImageGenDeletion(id, resultPath));
export const deleteImageGenHistory = (expected: ImageDeletePlan): Promise<ImageDeleteOutcome> =>
  wrapSpecta(spectaCommands.deleteImageGenHistory(expected)) as Promise<ImageDeleteOutcome>;
export const imageTaskLabels: Record<QueuedImageTask["state"], string> = {
  queued: "排队中",
  running: "请求已提交",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "会话中断",
};
