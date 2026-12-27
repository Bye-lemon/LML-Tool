import { isTauri, Channel } from "@tauri-apps/api/core";
import type { EmbeddingDownload } from "@/lib/generated/specta-bindings";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { createStore, useSelector } from "@tanstack/react-store";
import { queryClient, queryKeys } from "./query-client";
import { EMBEDDING_MODELS, type EmbeddingConfig, type EmbeddingModel } from "./nlp-embedding";
import { invalidateEmbeddingSession, runEmbeddingSession } from "./nlp-embedding-session";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export type EmbeddingCache = {
  model: string;
  revision: string;
  directory: string;
  bytes: number;
  ready: boolean;
  files: string[];
  fingerprint: string;
  descriptor?: EmbeddingModel;
  error?: string;
  status?: "ready" | "missing" | "corrupt" | "unreadable";
  inference_verified?: boolean;
  files_verified?: boolean;
};
function cachedModels() {
  return queryClient.getQueryData<EmbeddingCache[]>(queryKeys.assets.embeddingModels) ?? [];
}
function embeddingCacheOptions(verify = false) {
  return queryOptions({
    queryKey: queryKeys.assets.embeddingModels,
    staleTime: 0,
    gcTime: Infinity,
    retry: false,
    queryFn: async () => {
      if (verify) invalidateEmbeddingSession();
      const models = (await wrapSpecta(spectaCommands.nlpEmbeddingCacheList(verify))) as unknown as EmbeddingCache[];
      for (const old of cachedModels()) {
        const next = models.find((model) => model.model === old.model);
        if (!next?.ready || next.fingerprint !== old.fingerprint) invalidateEmbeddingSession(old.model);
      }
      return models;
    },
  });
}
export function getEmbeddingModelOptions(models: EmbeddingCache[] = cachedModels()): EmbeddingModel[] {
  const options = new Map(EMBEDDING_MODELS.map((model) => [model.id, model]));
  models.forEach((cache) => {
    if (cache.descriptor) options.set(cache.model, cache.descriptor);
  });
  return [...options.values()];
}
export function getEmbeddingModel(model: string) {
  return getEmbeddingModelOptions().find((item) => item.id === model);
}
export function refreshEmbeddingCache(verify = false): Promise<EmbeddingCache[]> {
  if (!isTauri()) return Promise.resolve([]);
  if (!verify) return queryClient.fetchQuery(embeddingCacheOptions());
  // A normal read already in flight must not satisfy an explicit full verification.
  // This barrier only orders verification; Query owns all data and fetch/error state.
  if (pendingVerification) return pendingVerification;
  const ongoing = queryClient.getQueryCache().find({ queryKey: queryKeys.assets.embeddingModels })?.promise;
  pendingVerification = Promise.resolve(ongoing)
    .catch(() => {})
    .then(() => queryClient.fetchQuery(embeddingCacheOptions(true)))
    .finally(() => {
      pendingVerification = null;
    });
  return pendingVerification;
}
let pendingVerification: Promise<EmbeddingCache[]> | null = null;
export function useEmbeddingModels() {
  const query = useQuery({ ...embeddingCacheOptions(), enabled: isTauri() }, queryClient);
  return { models: query.data ?? [], error: query.error ? String(query.error) : "", loading: query.isFetching };
}

const leaseStore = createStore("");
export function acquireEmbeddingLease(label: string) {
  const owner = leaseStore.get();
  if (owner) throw new Error(`请先等待或取消当前任务：${owner}`);
  leaseStore.setState(() => label);
  let released = false;
  return () => {
    if (!released) {
      released = true;
      leaseStore.setState(() => "");
    }
  };
}
export function useEmbeddingOwner() {
  return useSelector(leaseStore, (owner) => owner);
}

export async function downloadEmbeddingModel(
  model: string,
  source: EmbeddingConfig["source"],
  signal: AbortSignal,
  progress: (detail: string) => void,
) {
  if (!isTauri()) throw new Error("请在 Windows 桌面应用中管理本地模型。");
  signal.throwIfAborted();
  const release = acquireEmbeddingLease("模型下载");
  invalidateEmbeddingSession(model);
  let job: number | null = null;
  const abort = () => {
    if (job !== null) void wrapSpecta(spectaCommands.nlpEmbeddingCancel(job)).catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    job = await wrapSpecta(spectaCommands.nlpEmbeddingBegin());
    if (signal.aborted) {
      abort();
      signal.throwIfAborted();
    }
    for (const file of ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"]) {
      signal.throwIfAborted();
      progress(`读取 / 下载 ${file}`);
      const onProgress = new Channel<EmbeddingDownload>();
      onProgress.onmessage = (p) => {
        if (p.job === job && !signal.aborted)
          progress(
            `${p.file} · ${(p.downloaded / 1048576).toFixed(1)}${p.total ? ` / ${(p.total / 1048576).toFixed(1)}` : ""} MiB`,
          );
      };
      await wrapSpecta(spectaCommands.nlpEmbeddingFile(job, model, source, file, false, onProgress));
    }
    signal.throwIfAborted();
    await refreshEmbeddingCache(true);
  } finally {
    signal.removeEventListener("abort", abort);
    abort();
    release();
  }
}

export async function removeEmbeddingModel(plan: EmbeddingCache) {
  const release = acquireEmbeddingLease("删除模型缓存");
  invalidateEmbeddingSession(plan.model);
  try {
    await wrapSpectaVoid(spectaCommands.nlpEmbeddingCacheRemove(plan.model, plan.fingerprint));
    await refreshEmbeddingCache();
  } finally {
    release();
  }
}

/** Native picker is also the path authorization boundary. */
export async function importEmbeddingModel(
  signal: AbortSignal = new AbortController().signal,
  progress: (detail: string) => void = () => {},
): Promise<EmbeddingCache | null> {
  if (!isTauri()) throw new Error("请在 Windows 桌面应用中导入本地模型。");
  signal.throwIfAborted();
  const release = acquireEmbeddingLease("导入本地模型");
  try {
    const imported = (await wrapSpecta(spectaCommands.nlpEmbeddingImport())) as EmbeddingCache | null;
    if (!imported) return null;
    return await validateEmbeddingCache(imported, signal, progress);
  } finally {
    release();
  }
}

/** Caller holds the model lease throughout download/import and inference validation. */
export async function validateEmbeddingCache(
  imported: EmbeddingCache,
  signal: AbortSignal,
  progress: (detail: string) => void,
): Promise<EmbeddingCache> {
  invalidateEmbeddingSession(imported.model);
  const descriptor = imported.descriptor;
  if (!descriptor) throw new Error("模型包缺少已验证的配置描述。");
  try {
    signal.throwIfAborted();
    await runEmbeddingSession({
      model: imported.model,
      descriptor,
      signal,
      source: "hf-mirror",
      progress: (message) => progress(message.detail || "验证本地模型…"),
      message: {
        type: "encode",
        prepareRuntime: true,
        items: [{ text: descriptor.label, index: 0 }],
        role: "query",
        config: {
          model: imported.model,
          source: "hf-mirror",
          mode: "retrieval",
          units: "lines",
          allowTruncation: true,
          offline: true,
        },
      },
    });
    signal.throwIfAborted();
  } catch (error) {
    if (signal.aborted && imported.ready) throw error;
    await wrapSpecta(spectaCommands.nlpEmbeddingValidate(imported.model, descriptor.fingerprint, String(error)));
    await refreshEmbeddingCache();
    if (signal.aborted) throw error;
    throw new Error(`模型已缓存，但推理验证失败：${String(error)}`, { cause: error });
  }
  const verified = (await wrapSpecta(
    spectaCommands.nlpEmbeddingValidate(imported.model, descriptor.fingerprint, null),
  )) as unknown as EmbeddingCache;
  await refreshEmbeddingCache();
  if (!verified.ready) throw new Error(verified.error || "模型推理已执行，但缓存未通过完整性校验。");
  return verified;
}

export async function verifyEmbeddingModel(model: string, signal: AbortSignal, progress: (detail: string) => void) {
  signal.throwIfAborted();
  const release = acquireEmbeddingLease("验证模型推理");
  try {
    const cache = (await refreshEmbeddingCache(true)).find((entry) => entry.model === model);
    if (!cache) throw new Error("模型缓存不存在，请重新添加模型。");
    return await validateEmbeddingCache(cache, signal, progress);
  } finally {
    release();
  }
}

export { useEmbeddingSession, unloadEmbeddingSession } from "./nlp-embedding-session";
