import { invoke, isTauri, Channel } from "@tauri-apps/api/core";
import type { EmbeddingDownload } from "@/lib/generated/ipc-types";
import { useEffect, useSyncExternalStore } from "react";
import { EMBEDDING_MODELS, type EmbeddingConfig, type EmbeddingModel } from "./nlp-embedding";
import { invalidateEmbeddingSession, runEmbeddingSession } from "./nlp-embedding-session";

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
let cacheState: { models: EmbeddingCache[]; error: string; loading: boolean } = {
  models: [],
  error: "",
  loading: false,
};
const cacheListeners = new Set<() => void>();
let pendingRefresh: Promise<EmbeddingCache[]> | null = null;
function publishCache(next: typeof cacheState) {
  cacheState = next;
  cacheListeners.forEach((fn) => fn());
}
export function getEmbeddingModelOptions(models: EmbeddingCache[] = cacheState.models): EmbeddingModel[] {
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
  if (pendingRefresh) return verify ? pendingRefresh.then(() => refreshEmbeddingCache(true)) : pendingRefresh;
  if (!isTauri()) return Promise.resolve([]);
  publishCache({ ...cacheState, loading: true });
  if (verify) invalidateEmbeddingSession();
  pendingRefresh = invoke<EmbeddingCache[]>("nlp_embedding_cache_list", { verify })
    .then((models) => {
      cacheState.models.forEach((old) => {
        const next = models.find((model) => model.model === old.model);
        if (!next?.ready || next.fingerprint !== old.fingerprint) invalidateEmbeddingSession(old.model);
      });
      publishCache({ models, error: "", loading: false });
      return models;
    })
    .catch((e) => {
      publishCache({ ...cacheState, loading: false, error: String(e) });
      throw e;
    })
    .finally(() => {
      pendingRefresh = null;
    });
  return pendingRefresh;
}
const subscribeCache = (fn: () => void) => {
  cacheListeners.add(fn);
  return () => {
    cacheListeners.delete(fn);
  };
};
const getCache = () => cacheState;
export function useEmbeddingModels() {
  const state = useSyncExternalStore(subscribeCache, getCache, getCache);
  useEffect(() => {
    void refreshEmbeddingCache().catch(() => {});
  }, []);
  return state;
}

let owner = "";
const leaseListeners = new Set<() => void>();
function publishOwner(value: string) {
  owner = value;
  leaseListeners.forEach((fn) => fn());
}
export function acquireEmbeddingLease(label: string) {
  if (owner) throw new Error(`请先等待或取消当前任务：${owner}`);
  publishOwner(label);
  let released = false;
  return () => {
    if (!released) {
      released = true;
      publishOwner("");
    }
  };
}
const subscribeLease = (fn: () => void) => {
  leaseListeners.add(fn);
  return () => {
    leaseListeners.delete(fn);
  };
};
const getOwner = () => owner;
export function useEmbeddingOwner() {
  return useSyncExternalStore(subscribeLease, getOwner, getOwner);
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
    if (job !== null) void invoke("nlp_embedding_cancel", { job }).catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    job = await invoke<number>("nlp_embedding_begin");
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
      await invoke<ArrayBuffer>("nlp_embedding_file", { job, model, source, file, offline: false, onProgress });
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
    await invoke("nlp_embedding_cache_remove", { model: plan.model, fingerprint: plan.fingerprint });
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
    const imported = await invoke<EmbeddingCache | null>("nlp_embedding_import");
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
    await invoke("nlp_embedding_validate", {
      model: imported.model,
      fingerprint: descriptor.fingerprint,
      error: String(error),
    });
    await refreshEmbeddingCache();
    if (signal.aborted) throw error;
    throw new Error(`模型已缓存，但推理验证失败：${String(error)}`);
  }
  const verified = await invoke<EmbeddingCache>("nlp_embedding_validate", {
    model: imported.model,
    fingerprint: descriptor.fingerprint,
    error: null,
  });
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
