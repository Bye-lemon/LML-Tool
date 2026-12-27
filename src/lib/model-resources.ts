import { Channel } from "@tauri-apps/api/core";
import { requireModelToolchainDesktop } from "@/lib/model-toolchain-command";
import { commands as spectaCommands, type Value } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

export interface ModelProgress {
  status: string;
  completed?: number;
  total?: number;
  digest?: string;
  message?: string;
  fileIndex?: number;
  fileCount?: number;
  engine?: string;
}
export type HubSource = "huggingface" | "hf-mirror" | "modelscope";
export const hubSourceLabels: Record<HubSource, string> = {
  huggingface: "Hugging Face",
  "hf-mirror": "HF-Mirror",
  modelscope: "ModelScope",
};
export function modelProgressLabel(status: string): string {
  const labels: Record<string, string> = {
    waiting: "等待下载",
    starting: "开始下载，正在连接",
    "starting-blob": "开始下载文件层",
    downloading: "正在下载",
    "xet-preparing": "正在准备官方 Xet 加速",
    "xet-downloading": "正在通过官方 Xet 加速下载",
    "http-fallback": "已切换为标准 HTTP 下载",
    verifying: "正在校验 SHA-256",
    completed: "下载完成",
    cancelled: "下载已取消",
    failed: "下载失败",
    "pulling manifest": "正在获取模型清单",
    "verifying sha256 digest": "正在校验 SHA-256",
    "writing manifest": "正在写入模型清单",
    success: "下载完成",
  };
  return labels[status] ?? (status.startsWith("pulling ") ? `正在拉取 ${status.slice(8)}` : status);
}
export interface LibraryPreview {
  model: string;
  digest: string;
  size: number;
  blobs: number;
  layers: { digest: string; size: number; mediaType: string }[];
}
export interface HubFile {
  rfilename: string;
  size?: number;
  lfs?: { size?: number; sha256?: string };
}
export interface HubListing {
  source?: HubSource;
  sha: string;
  siblings: HubFile[];
}
export interface ModelRecord {
  storage?: "tokenizer" | "embedding";
  source?: HubSource | "ollama-library";
  model?: string;
  id: string;
  repository: string;
  revision: string;
  file: string;
  size: number;
  path: string;
  snapshotDirectory?: string;
  status: string;
  sha256?: string;
  actualSha256?: string;
  transferEngine?: string;
}
export interface OllamaModel {
  name: string;
  model?: string;
  digest: string;
  size: number;
}
export interface DeleteModelPlan {
  token: string;
  endpoint: string;
  model: string;
  digest: string;
  size: number;
  effect: string;
}
export async function modelResources<T>(
  request: Record<string, unknown>,
  progress?: (event: ModelProgress) => void,
): Promise<T> {
  requireModelToolchainDesktop();
  const onProgress = new Channel<Value>();
  onProgress.onmessage = (event) => progress?.(event as unknown as ModelProgress);
  return wrapSpecta(spectaCommands.modelResources(request as Value, onProgress)) as Promise<T>;
}
export function modelBenchmarkLink(endpoint: string, model: string): string {
  return `/tools/llm-benchmark?${new URLSearchParams({ endpoint: `${endpoint.replace(/\/$/, "")}/v1`, model }).toString()}`;
}
