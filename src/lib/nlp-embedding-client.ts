import { useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { embeddingUnits, type EmbeddingConfig, type EmbeddingResult } from "./nlp-embedding";
import { acquireEmbeddingLease, getEmbeddingModel, refreshEmbeddingCache } from "./nlp-embedding-models";
import { invalidateEmbeddingSession, runEmbeddingSession } from "./nlp-embedding-session";
type Snapshot = {
  status: "idle" | "running" | "done" | "error" | "canceled";
  detail: string;
  progress?: number;
  error: string;
  result: EmbeddingResult | null;
  input: { left: string; right: string; config: EmbeddingConfig } | null;
};
let state: Snapshot = { status: "idle", detail: "", error: "", result: null, input: null };
let controller: AbortController | null = null;
let generation = 0;
let releaseCurrent: (() => void) | null = null;
const listeners = new Set<() => void>();
function update(next: Partial<Snapshot>) {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
}
export function cancelEmbedding() {
  generation++;
  controller?.abort();
  controller = null;
  invalidateEmbeddingSession();
  releaseCurrent?.();
  releaseCurrent = null;
  update({ status: "canceled", detail: "已取消本地推理。", progress: undefined });
}
export async function startEmbedding(left: string, right: string, config: EmbeddingConfig) {
  if (state.status === "running") return;
  let release: (() => void) | undefined;
  try {
    release = acquireEmbeddingLease("文本对比推理");
  } catch (error) {
    update({ status: "error", error: String(error) });
    return;
  }
  config = { ...config, offline: true };
  const id = ++generation;
  releaseCurrent = release;
  const abort = new AbortController();
  controller = abort;
  update({
    status: "running",
    error: "",
    detail: "准备本地模型…",
    progress: undefined,
    input: { left, right, config },
    result: null,
  });
  let started!: () => void;
  const startup = new Promise<void>((resolve) => {
    started = resolve;
  });
  void (async () => {
    try {
      embeddingUnits(left, config.units);
      embeddingUnits(right, config.units);
      const cacheStart = performance.now();
      if (isTauri()) {
        const models = await refreshEmbeddingCache();
        abort.signal.throwIfAborted();
        if (!models.some((model) => model.model === config.model && model.ready))
          throw new Error("所选模型缓存不完整，请先在 Embedding 实验室下载或修复。");
      }
      const pending = runEmbeddingSession<EmbeddingResult>({
        model: config.model,
        descriptor: getEmbeddingModel(config.model),
        signal: abort.signal,
        source: config.source,
        cacheMs: performance.now() - cacheStart,
        message: { type: "run", left, right, config },
        progress: (message) => {
          if (id === generation)
            update({
              detail: message.detail || `${message.file || "模型"} · ${message.status || "加载中"}`,
              progress:
                message.progress !== undefined
                  ? message.progress / 100
                  : message.completed !== undefined && message.total
                    ? message.completed / message.total
                    : undefined,
            });
        },
      });
      await Promise.resolve();
      started();
      const result = await pending;
      if (id === generation) update({ status: "done", result, detail: "本地推理完成", progress: 1 });
    } catch (error) {
      if (id === generation)
        update({
          status: abort.signal.aborted ? "canceled" : "error",
          error: String(error),
          detail: "本地 embedding 未完成。",
        });
    } finally {
      started();
      release?.();
      if (id === generation) releaseCurrent = null;
      if (controller === abort) controller = null;
    }
  })();
  return startup;
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
export function useEmbeddingTask() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
