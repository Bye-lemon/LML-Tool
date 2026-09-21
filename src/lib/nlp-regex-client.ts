import type { RegexRequest, RegexResult } from "./nlp-regex";
import { runWorkerTask } from "./worker-task";

export function runRegexWorker(request: RegexRequest, signal?: AbortSignal, timeoutMs = 2000): Promise<RegexResult> {
  return runWorkerTask(
    () => new Worker(new URL("./nlp-regex.worker.ts", import.meta.url), { type: "module" }),
    request,
    {
      signal,
      timeoutMs,
      cancelled: "提取已取消。",
      timedOut: "正则执行超过 2 秒，已终止后台任务。请简化表达式或缩小输入。",
      failed: "正则后台任务失败，请检查表达式或重试。",
    },
  );
}
