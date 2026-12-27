import { vectorRows, type CorpusLine, type VectorCollection } from "./nlp-vector-lab";
import { isTauri } from "@tauri-apps/api/core";
import { acquireEmbeddingLease, refreshEmbeddingCache, getEmbeddingModel } from "./nlp-embedding-models";
import { runEmbeddingSession } from "./nlp-embedding-session";
import type { EmbeddingModel, EmbeddingTimings, EmbeddingUnit } from "./nlp-embedding";
import { commands as spectaCommands, type Value } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";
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

export async function createEmbeddingCollection(options: {
  rows: CorpusLine[];
  name: string;
  source: string;
  model: string;
  allowTruncation: boolean;
  signal: AbortSignal;
  progress: (detail: string, completed?: number, total?: number) => void;
  committing: () => void;
  executionDevice: "CPU" | "GPU";
}): Promise<VectorCollection> {
  const { rows, name, source, model, signal, progress, executionDevice, allowTruncation } = options;
  const descriptor = getEmbeddingModel(model);
  if (descriptor && "backend" in descriptor.protocol) {
    const release = acquireEmbeddingLease("语料向量化与建库");
    try {
      const cached = await refreshEmbeddingCache();
      signal.throwIfAborted();
      if (!cached.some((item) => item.model === model && item.ready)) throw new Error("所选模型缓存不完整，请先修复。");
      const result = await runEmbeddingSession<{ inferenceMs: number; collection: VectorCollection }>({
        model,
        descriptor,
        signal,
        source: "hf-mirror",
        nativeCollection: { name, source, rows },
        progress: (message) => {
          if (message.phase === "commit") options.committing();
          progress(message.detail || "加载本地模型…", message.completed, message.total);
        },
        message: {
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
      return result.collection;
    } finally {
      release();
    }
  }
  const encoded = await encodeEmbeddingBatch(
    rows.map((row) => ({ text: row.text, index: row.line - 1 })),
    model,
    "passage",
    allowTruncation,
    signal,
    progress,
    executionDevice,
  );
  signal.throwIfAborted();
  options.committing();
  progress("写入本地向量库…");
  return wrapSpecta(
    spectaCommands.nlpVectorCreate({
      name,
      source: source ?? "",
      model,
      revision: encoded.revision ?? "",
      fingerprint: encoded.fingerprint ?? "",
      embeddingConfig: encoded.modelSpec as unknown as Value,
      rows: vectorRows(rows, encoded.units),
    }),
  ) as Promise<VectorCollection>;
}
