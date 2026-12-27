import { Channel, isTauri } from "@tauri-apps/api/core";
import type {
  EmbeddingDownload_Serialize as EmbeddingDownload,
  EmbeddingHubPreview_Serialize as EmbeddingHubPreview,
  EmbeddingHubRequest,
} from "@/lib/generated/specta-bindings";
import { acquireEmbeddingLease, validateEmbeddingCache, refreshEmbeddingCache } from "./nlp-embedding-models";
import type { EmbeddingCache } from "./nlp-embedding-models";
import type { EmbeddingConfig } from "./nlp-embedding";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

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
    if (job !== null) void wrapSpecta(spectaCommands.nlpEmbeddingCancel(job)).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    job = await wrapSpecta(spectaCommands.nlpEmbeddingBegin());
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
    const preview = await wrapSpecta(
      spectaCommands.nlpEmbeddingHubInspect(job, repository, revision, source, weightFile?.trim() || null, onProgress),
    );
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
      const cache = await wrapSpecta(spectaCommands.nlpEmbeddingHubDownload(job, request, onProgress));
      progress("文件已缓存，正在验证本地推理…");
      return await validateEmbeddingCache(cache as unknown as EmbeddingCache, signal, progress);
    } finally {
      await refreshEmbeddingCache().catch(() => {});
    }
  });
}
