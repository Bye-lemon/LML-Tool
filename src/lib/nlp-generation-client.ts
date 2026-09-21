import type { GenerationPair, GenerationReport, GenerationSettings } from "./nlp-generation-metrics";
import { runWorkerTask } from "./worker-task";

export function runGenerationMetrics(
  pairs: GenerationPair[],
  settings: GenerationSettings,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<GenerationReport> {
  return runWorkerTask(
    () => new Worker(new URL("./nlp-generation-worker.ts", import.meta.url), { type: "module" }),
    { pairs, settings },
    {
      signal,
      timeoutMs: 10000,
      cancelled: () => new DOMException("已取消", "AbortError"),
      onProgress,
      timedOut: "评测超过 10 秒预算，请减少样本或文本长度。",
      failed: (event) => event.message || "评测 Worker 启动失败。",
    },
  );
}
