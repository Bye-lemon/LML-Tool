import { Channel, isTauri } from "@tauri-apps/api/core";
import { createStore, useSelector } from "@tanstack/react-store";
import type { EmbeddingModel, EmbeddingTimings } from "./nlp-embedding";
import {
  commands as spectaCommands,
  type EmbeddingDownload_Serialize,
  type Value,
} from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

type SessionState = { model: string | null; loadedAt: number | null; busy: boolean; idleExpiresAt: number | null };
const sessionStore = createStore<SessionState>({ model: null, loadedAt: null, busy: false, idleExpiresAt: null });
let worker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let sessionEpoch = 0;
let nativeSession: string | undefined;
let invalidatedWhileBusy = false;
const IDLE_MS = 5 * 60 * 1000;
function publish(next: SessionState) {
  sessionStore.setState(() => next);
}
export function useEmbeddingSession() {
  return useSelector(sessionStore, (state) => state);
}
export function unloadEmbeddingSession() {
  if (sessionStore.get().busy) throw new Error("请先取消或等待当前推理任务，再释放内存模型。");
  destroy();
}
export function invalidateEmbeddingSession(model?: string) {
  if (!model || sessionStore.get().model === model) {
    if (sessionStore.get().busy) invalidatedWhileBusy = true;
    else destroy();
  }
}
function destroy() {
  if (nativeSession) {
    void wrapSpectaVoid(spectaCommands.nlpEmbeddingNativeRelease(nativeSession)).catch(() => {});
    nativeSession = undefined;
  }
  sessionEpoch++;
  invalidatedWhileBusy = false;
  clearTimeout(idleTimer);
  worker?.terminate();
  worker = null;
  publish({ model: null, loadedAt: null, busy: false, idleExpiresAt: null });
}
/** A single resident worker shared by comparison and vector lab. Callers own the lease. */
export async function runEmbeddingSession<T extends { inferenceMs: number; timings?: EmbeddingTimings }>(options: {
  message: Record<string, unknown>;
  model: string;
  descriptor?: EmbeddingModel;
  signal: AbortSignal;
  source: string;
  cacheMs?: number;
  nativeCollection?: { name: string; source: string; rows: import("./nlp-vector-lab").CorpusLine[] };
  progress: (message: {
    detail?: string;
    phase?: string;
    file?: string;
    status?: string;
    progress?: number;
    completed?: number;
    total?: number;
  }) => void;
}): Promise<T> {
  const { signal, model, descriptor } = options;
  signal.throwIfAborted();
  if (sessionStore.get().busy) throw new Error("已有本地模型推理正在运行。");
  clearTimeout(idleTimer);
  if (sessionStore.get().model !== model) destroy();
  const started = performance.now();
  const native = isTauri();
  let job: number | null = null;
  const cancelJob = async () => {
    if (job === null) return;
    const activeJob = job;
    job = null;
    await wrapSpecta(spectaCommands.nlpEmbeddingCancel(activeJob)).catch(() => {});
  };
  const epoch = ++sessionEpoch;
  publish({ ...sessionStore.get(), model, busy: true, idleExpiresAt: null });
  const abortPending = () => {
    if (epoch === sessionEpoch) destroy();
    void cancelJob();
  };
  signal.addEventListener("abort", abortPending, { once: true });
  try {
    if (native) job = await wrapSpecta(spectaCommands.nlpEmbeddingBegin());
    signal.throwIfAborted();
    if (descriptor && "backend" in descriptor.protocol) {
      if (!native) throw new Error("该模型需要 Windows 桌面应用的本机推理环境。");
      const onProgress = new Channel<Value>();
      onProgress.onmessage = (value) => {
        if (!signal.aborted && epoch === sessionEpoch)
          options.progress(value as Parameters<typeof options.progress>[0]);
      };
      const result = (await (options.nativeCollection
        ? wrapSpecta(
            spectaCommands.nlpEmbeddingNativeCreateCollection(
              job ?? 0,
              model,
              options.message as Value,
              options.nativeCollection.name,
              options.nativeCollection.source,
              options.nativeCollection.rows as Value[],
              onProgress,
            ),
          )
        : wrapSpecta(
            spectaCommands.nlpEmbeddingNativeInfer(job ?? 0, model, options.message as Value, onProgress),
          ))) as T & {
        runtimeSession?: string;
      };
      if (!options.nativeCollection && signal.aborted) {
        if (result.runtimeSession)
          await wrapSpectaVoid(spectaCommands.nlpEmbeddingNativeRelease(result.runtimeSession)).catch(() => {});
        signal.throwIfAborted();
      }
      const cacheMs = options.cacheMs ?? 0;
      result.timings = {
        loadMs: 0,
        tokenizeMs: 0,
        inferenceMs: result.inferenceMs,
        warm: false,
        ...result.timings,
        cacheMs,
        totalMs: performance.now() - started + cacheMs,
      };
      nativeSession = result.runtimeSession;
      if (invalidatedWhileBusy) destroy();
      else {
        publish({ model, busy: false, loadedAt: Date.now(), idleExpiresAt: Date.now() + IDLE_MS });
        idleTimer = setTimeout(destroy, IDLE_MS);
      }
      return result;
    }
    if (!worker) worker = new Worker(new URL("./nlp-embedding.worker.ts", import.meta.url), { type: "module" });
    const activeWorker = worker;
    const result = await new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout>;
      const finish = (error?: unknown, value?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        activeWorker.onmessage = null;
        activeWorker.onerror = null;
        if (value) resolve(value);
        else reject(error);
      };
      const abort = () => finish(new DOMException("已取消本地推理。", "AbortError"));
      const reset = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new Error("模型加载或推理超过 5 分钟没有进展，已释放模型。")), 300000);
      };
      signal.addEventListener("abort", abort, { once: true });
      reset();
      activeWorker.onerror = (event) => finish(new Error(event.message || "本地推理 Worker 加载失败。"));
      activeWorker.onmessage = (event) => {
        if (settled) return;
        const message = event.data;
        reset();
        if (message.type === "file") {
          if (message.model !== model) {
            finish(new Error("模型文件请求与当前任务不一致。"));
            return;
          }
          const noopProgress = new Channel<EmbeddingDownload_Serialize>();
          noopProgress.onmessage = () => {};
          void wrapSpecta(
            spectaCommands.nlpEmbeddingFile(job ?? 0, model, options.source, message.file, true, noopProgress),
          )
            .then((buffer) => {
              const arrayBuffer = buffer as ArrayBuffer;
              if (!settled)
                activeWorker.postMessage({ type: "file-result", id: message.id, buffer: arrayBuffer }, [arrayBuffer]);
            })
            .catch((error) => {
              if (!settled) activeWorker.postMessage({ type: "file-result", id: message.id, error: String(error) });
            });
        } else if (message.type === "progress") options.progress(message);
        else if (message.type === "result") finish(undefined, message.result);
        else if (message.type === "encoded") finish(undefined, message);
        else if (message.type === "error") finish(new Error(message.error));
      };
      try {
        activeWorker.postMessage({ ...options.message, native, ...(descriptor ? { modelSpec: descriptor } : {}) });
      } catch (error) {
        finish(error);
      }
    });
    signal.throwIfAborted();
    const cacheMs = options.cacheMs ?? 0;
    result.timings = {
      loadMs: 0,
      tokenizeMs: 0,
      inferenceMs: result.inferenceMs,
      warm: sessionStore.get().loadedAt !== null,
      ...result.timings,
      cacheMs,
      totalMs: performance.now() - started + cacheMs,
    };
    if (invalidatedWhileBusy) destroy();
    else {
      publish({
        model,
        busy: false,
        loadedAt: sessionStore.get().loadedAt ?? Date.now(),
        idleExpiresAt: Date.now() + IDLE_MS,
      });
      idleTimer = setTimeout(destroy, IDLE_MS);
    }
    return result;
  } catch (error) {
    if (epoch === sessionEpoch) destroy();
    throw error;
  } finally {
    signal.removeEventListener("abort", abortPending);
    await cancelJob();
  }
}
