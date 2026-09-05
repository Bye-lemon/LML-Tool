import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { embeddingUnits, type EmbeddingConfig, type EmbeddingResult } from "./nlp-embedding";

type Snapshot = {
  status: "idle" | "running" | "done" | "error" | "canceled";
  detail: string;
  progress?: number;
  error: string;
  result: EmbeddingResult | null;
  input: { left: string; right: string; config: EmbeddingConfig } | null;
};
let state: Snapshot = { status: "idle", detail: "", error: "", result: null, input: null };
let worker: Worker | null = null;
let generation = 0;
let nativeJob: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let poll: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();
function update(next: Partial<Snapshot>) {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
}
function clearTimers() {
  if (timer) clearTimeout(timer);
  if (poll) clearInterval(poll);
  timer = null;
  poll = null;
}
export function cancelEmbedding() {
  generation++;
  clearTimers();
  worker?.terminate();
  worker = null;
  if (nativeJob !== null) void invoke("nlp_embedding_cancel", { job: nativeJob }).catch(() => {});
  nativeJob = null;
  update({ status: "canceled", detail: "已取消；完整下载文件仍保留在缓存中。", progress: undefined });
}
export async function startEmbedding(left: string, right: string, config: EmbeddingConfig) {
  if (state.status === "running") return;
  const id = ++generation;
  update({
    status: "running",
    error: "",
    detail: "准备本地模型…",
    progress: undefined,
    input: { left, right, config },
    result: null,
  });
  try {
    embeddingUnits(left, config.units);
    embeddingUnits(right, config.units);
    const native = isTauri();
    if (native) {
      const job = await invoke<number>("nlp_embedding_begin");
      if (id !== generation) {
        void invoke("nlp_embedding_cancel", { job });
        return;
      }
      nativeJob = job;
      poll = setInterval(() => {
        void invoke<{ job: number; file: string; downloaded: number; total: number | null } | null>(
          "nlp_embedding_progress",
        )
          .then((value) => {
            if (id === generation && state.status === "running" && value?.job === nativeJob) {
              update({
                detail: `${value.file} · ${(value.downloaded / 1048576).toFixed(1)} MiB`,
                progress: value.total ? value.downloaded / value.total : undefined,
              });
            }
          })
          .catch(() => {});
      }, 500);
    }
    if (!worker) worker = new Worker(new URL("./nlp-embedding.worker.ts", import.meta.url), { type: "module" });
    const currentWorker = worker;
    const fail = (error: string) => {
      if (id !== generation) return;
      cancelEmbedding();
      update({ status: "error", error, detail: "本地 embedding 未完成。" });
    };
    currentWorker.onerror = (event) => fail(event.message || "本地推理 Worker 加载失败。");
    currentWorker.onmessage = (event) => {
      if (id !== generation) return;
      const message = event.data;
      if (message.type === "file") {
        void invoke<ArrayBuffer>("nlp_embedding_file", {
          job: nativeJob,
          model: message.model,
          source: config.source,
          file: message.file,
          offline: config.offline,
        })
          .then((buffer) => {
            if (id === generation) currentWorker.postMessage({ type: "file-result", id: message.id, buffer }, [buffer]);
          })
          .catch((error) => {
            if (id === generation)
              currentWorker.postMessage({ type: "file-result", id: message.id, error: String(error) });
          });
      } else if (message.type === "progress") {
        if (message.phase === "encoding" && poll) {
          clearInterval(poll);
          poll = null;
        }
        update({
          detail: message.detail || `${message.file || "模型"} · ${message.status || "加载中"}`,
          progress:
            message.progress !== undefined
              ? message.progress / 100
              : message.completed && message.total
                ? message.completed / message.total
                : undefined,
        });
      } else if (message.type === "result") {
        clearTimers();
        update({ status: "done", result: message.result, detail: "本地推理完成", progress: 1 });
      } else if (message.type === "error") fail(message.error);
    };
    timer = setTimeout(() => fail("模型加载或推理超过 20 分钟，已停止本次任务。"), 1200000);
    currentWorker.postMessage({ type: "run", left, right, config, native });
  } catch (error) {
    if (id === generation) {
      cancelEmbedding();
      update({ status: "error", error: String(error) });
    }
  }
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
