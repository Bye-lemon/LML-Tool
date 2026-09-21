import type { CorpusFile } from "./nlp-corpus";
import { runWorkerTask } from "./worker-task";

export function readCorpusInWorker(file: File, signal?: AbortSignal) {
  return runWorkerTask<CorpusFile>(
    () => new Worker(new URL("./nlp-corpus.worker.ts", import.meta.url), { type: "module" }),
    { kind: "read", file },
    {
      signal,
      timeoutMs: 45000,
      cancelled: "语料分析已取消",
      timedOut: "语料解析超过 45 秒，已终止；请拆分文件后重试",
      failed: "语料处理线程失败，请检查文件格式或减小文件",
    },
  );
}
