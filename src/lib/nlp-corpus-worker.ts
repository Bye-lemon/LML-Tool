import type { CorpusFile, CorpusReport, CorpusDuplicateMode } from "./nlp-corpus";

function runWorker<T>(message: unknown, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("语料分析已取消"));
      return;
    }
    const worker = new Worker(new URL("./nlp-corpus.worker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const finish = (result?: T, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if (error) reject(new Error(error));
      else resolve(result as T);
    };
    const abort = () => {
      finish(undefined, "语料分析已取消");
    };
    const timer = setTimeout(() => finish(undefined, "语料解析超过 45 秒，已终止；请拆分文件后重试"), 45000);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ result: T; error?: string }>) => {
      finish(event.data.result, event.data.error);
    };
    worker.onerror = () => {
      finish(undefined, "语料处理线程失败，请检查文件格式或减小文件");
    };
    try {
      worker.postMessage(message);
    } catch (error) {
      finish(undefined, error instanceof Error ? error.message : String(error));
    }
  });
}
export const readCorpusInWorker = (file: File, signal?: AbortSignal) =>
  runWorker<CorpusFile>({ kind: "read", file }, signal);
export const inspectCorpusInWorker = (
  files: { data: CorpusFile; field: string }[],
  maxLength: number,
  signal?: AbortSignal,
  duplicateMode: CorpusDuplicateMode = "exact",
) => runWorker<CorpusReport>({ kind: "inspect", files, maxLength, duplicateMode }, signal);
