import { isTauri } from "@tauri-apps/api/core";
import { acquireEmbeddingLease, refreshEmbeddingCache, getEmbeddingModel } from "./nlp-embedding-models";
import { runEmbeddingSession } from "./nlp-embedding-session";
import type { EmbeddingModel, EmbeddingTimings, EmbeddingUnit } from "./nlp-embedding";
export type EncodedBatch = {
  units: EmbeddingUnit[];
  revision: string;
  inferenceMs: number;
  timings?: EmbeddingTimings;
  fingerprint?: string;
  modelSpec?: EmbeddingModel;
  runtime?: string;
};
export async function encodeEmbeddingBatch(
  items: { text: string; index: number }[],
  model: string,
  role: "query" | "passage",
  allowTruncation: boolean,
  signal: AbortSignal,
  progress: (detail: string, completed?: number, total?: number) => void,
  executionDevice: "CPU" | "GPU" = "CPU",
): Promise<EncodedBatch> {
  if (!isTauri()) throw new Error("请在 Windows 桌面应用中使用本地模型推理与向量库。");
  signal.throwIfAborted();
  const release = acquireEmbeddingLease(role === "query" ? "Query 向量化" : "语料向量化");
  try {
    const started = performance.now();
    const cached = await refreshEmbeddingCache();
    signal.throwIfAborted();
    if (!cached.some((m) => m.model === model && m.ready))
      throw new Error("所选模型缓存不完整，请先在模型管理中下载或修复。");
    return await runEmbeddingSession<EncodedBatch>({
      model,
      descriptor: getEmbeddingModel(model),
      signal,
      source: "hf-mirror",
      cacheMs: performance.now() - started,
      progress: (message) => progress(message.detail || "加载本地模型…", message.completed, message.total),
      message: {
        type: "encode",
        items,
        role,
        config: {
          model,
          source: "hf-mirror",
          mode: "retrieval",
          units: "lines",
          allowTruncation,
          offline: true,
          executionDevice,
        },
      },
    });
  } finally {
    release();
  }
}
