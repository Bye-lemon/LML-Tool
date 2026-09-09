import type { GenerationPair, GenerationReport, GenerationSettings } from "./nlp-generation-metrics";
export function runGenerationMetrics(
  pairs: GenerationPair[],
  settings: GenerationSettings,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<GenerationReport> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("已取消", "AbortError"));
      return;
    }
    const worker = new Worker(new URL("./nlp-generation-worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(new DOMException("已取消", "AbortError"));
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("评测超过 10 秒预算，请减少样本或文本长度。"));
    }, 10000);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ done?: number; result?: GenerationReport; error?: string }>) => {
      if (event.data.done !== undefined) onProgress(event.data.done);
      if (event.data.result) {
        finish();
        resolve(event.data.result);
      } else if (event.data.error) {
        finish();
        reject(new Error(event.data.error));
      }
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || "评测 Worker 启动失败。"));
    };
    try {
      worker.postMessage({ pairs, settings });
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
