import { useSyncExternalStore } from "react";
import type { DatasetManifest, DatasetRecord } from "./nlp-dataset";
import type { UnicodeDatasetReport } from "./nlp-unicode-dataset";

let state: { busy: boolean; error: string | null; report: UnicodeDatasetReport | null } = {
  busy: false,
  error: null,
  report: null,
};
const listeners = new Set<() => void>();
let worker: Worker | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const publish = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};
const finish = () => {
  worker?.terminate();
  worker = null;
  if (timer) clearTimeout(timer);
  timer = null;
};
export function startUnicodeDataset(records: DatasetRecord[], manifest: DatasetManifest) {
  if (state.busy) return;
  publish({ busy: true, error: null });
  try {
    worker = new Worker(new URL("./nlp-unicode-dataset.worker.ts", import.meta.url), { type: "module" });
    const current = worker;
    worker.onmessage = (event: MessageEvent<{ result?: UnicodeDatasetReport; error?: string }>) => {
      if (worker !== current) return;
      finish();
      publish({
        busy: false,
        error: event.data.error ?? null,
        ...(event.data.result ? { report: event.data.result } : {}),
      });
    };
    worker.onerror = () => {
      if (worker !== current) return;
      finish();
      publish({ busy: false, error: "Unicode 分析线程失败" });
    };
    timer = setTimeout(() => {
      if (worker !== current) return;
      finish();
      publish({ busy: false, error: "分析超过 15 秒，已终止；请减少入选记录" });
    }, 15000);
    worker.postMessage({ records, manifest });
  } catch (error) {
    finish();
    publish({ busy: false, error: String(error) });
  }
}
export function cancelUnicodeDataset() {
  finish();
  publish({ busy: false, error: "已取消本次分析；保留上次完成的报告" });
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useUnicodeDatasetReport() {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
