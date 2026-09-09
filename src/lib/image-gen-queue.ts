import { invokeCommand as invoke } from "@/lib/command-error";
import type { GeneratedImageDto, ImageGenRequestDto, ImageEditRequestDto } from "@/lib/tauri-commands";
export type QueuedImageRequest =
  | { mode: "generate"; request: ImageGenRequestDto }
  | { mode: "edit"; request: ImageEditRequestDto };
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
export const listImageGenTasks = () => invoke<QueuedImageTask[]>("list_image_gen_tasks");
export const enqueueImageGenTask = (id: string, request: QueuedImageRequest, retryOf: string | null = null) =>
  invoke<QueuedImageTask>("enqueue_image_gen_task", { id, request, retryOf });
export const cancelImageGenTask = (id: string) => invoke<void>("cancel_image_gen_task", { id });
export const readImageGenTaskResults = (id: string) =>
  invoke<GeneratedImageDto[]>("read_image_gen_task_results", { id });
export const listImageGenFavorites = () => invoke<string[]>("list_image_gen_favorites");
export const setImageGenFavorite = (id: string, path: string, value: boolean) =>
  invoke<void>("set_image_gen_favorite", { id, path, value });
export const readImageGenThumbnail = (id: string, path: string) =>
  invoke<string>("read_image_gen_thumbnail", { id, path });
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
  invoke<ImageDeletePlan>("plan_image_gen_deletion", { id, resultPath });
export const deleteImageGenHistory = (expected: ImageDeletePlan) =>
  invoke<ImageDeleteOutcome>("delete_image_gen_history", { expected });
export const imageTaskLabels: Record<QueuedImageTask["state"], string> = {
  queued: "排队中",
  running: "请求已提交",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "会话中断",
};
