import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { EmbeddingDownload, EmbeddingHubPreview, EmbeddingHubRequest } from "@/lib/generated/ipc-types";
import {
  acquireEmbeddingLease,
  validateEmbeddingCache,
  refreshEmbeddingCache,
  type EmbeddingCache,
} from "./nlp-embedding-models";
import type { EmbeddingConfig } from "./nlp-embedding";

export type { EmbeddingHubPreview, EmbeddingHubRequest };
async function hubJob<T>(
  label: string,
  signal: AbortSignal,
  progress: (detail: string) => void,
  action: (job: number, channel: Channel<EmbeddingDownload>) => Promise<T>,
) {
  if (!isTauri()) throw new Error("请在 Windows 桌面应用中下载模型。");
  signal.throwIfAborted();
  const release = acquireEmbeddingLease(label);
  let job: number | null = null;
  const cancel = () => {
    if (job !== null) void invoke("nlp_embedding_cancel", { job }).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    job = await invoke<number>("nlp_embedding_begin");
    signal.throwIfAborted();
    const channel = new Channel<EmbeddingDownload>();
    channel.onmessage = (event) => {
      if (event.job !== job || signal.aborted) return;
      progress(
        `${event.file} · ${(event.downloaded / 1048576).toFixed(1)}${event.total ? ` / ${(event.total / 1048576).toFixed(1)}` : ""} MiB`,
      );
    };
    return await action(job, channel);
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    release();
  }
}

export function inspectEmbeddingHub(
  repository: string,
  revision: string,
  source: EmbeddingConfig["source"],
  signal: AbortSignal,
  progress: (detail: string) => void,
  weightFile?: string,
) {
  return hubJob("检查 HF 模型", signal, progress, async (job, onProgress) => {
    const preview = await invoke<EmbeddingHubPreview>("nlp_embedding_hub_inspect", {
      job,
      repository,
      revision,
      source,
      onProgress,
      weightFile: weightFile?.trim() || null,
    });
    signal.throwIfAborted();
    return preview;
  });
}

export function downloadEmbeddingHub(
  request: EmbeddingHubRequest,
  signal: AbortSignal,
  progress: (detail: string) => void,
) {
  return hubJob("下载 HF 模型", signal, progress, async (job, onProgress) => {
    try {
      const cache = await invoke<EmbeddingCache>("nlp_embedding_hub_download", { job, request, onProgress });
      progress("文件已缓存，正在验证本地推理…");
      return await validateEmbeddingCache(cache, signal, progress);
    } finally {
      await refreshEmbeddingCache().catch(() => {});
    }
  });
}
