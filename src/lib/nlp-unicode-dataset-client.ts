import { createStore, useSelector } from "@tanstack/react-store";
import type { DatasetManifest, DatasetRecord } from "./nlp-dataset";
import type { UnicodeDatasetReport } from "./nlp-unicode-dataset";

type State = { busy: boolean; error: string | null; report: UnicodeDatasetReport | null };
const reportStore = createStore<State>({
  busy: false,
  error: null,
  report: null,
});
let worker: Worker | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const publish = (next: Partial<State>) => {
  reportStore.setState((state) => ({ ...state, ...next }));
};
const finish = () => {
  worker?.terminate();
  worker = null;
  if (timer) clearTimeout(timer);
  timer = null;
};
export function startUnicodeDataset(records: DatasetRecord[], manifest: DatasetManifest) {
  if (reportStore.get().busy) return;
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
export function useUnicodeDatasetReport() {
  return useSelector(reportStore, (state) => state);
}
