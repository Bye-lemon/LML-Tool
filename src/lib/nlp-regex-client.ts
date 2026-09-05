import type { RegexRequest, RegexResult } from "./nlp-regex";
export function runRegexWorker(request: RegexRequest, signal?: AbortSignal, timeoutMs = 2000): Promise<RegexResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("提取已取消。"));
      return;
    }
    const worker = new Worker(new URL("./nlp-regex.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new Error("提取已取消。"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("正则执行超过 2 秒，已终止后台任务。请简化表达式或缩小输入。"));
    }, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ result?: RegexResult; error?: string }>) => {
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.result!);
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error("正则后台任务失败，请检查表达式或重试。"));
    };
    worker.postMessage(request);
  });
}
