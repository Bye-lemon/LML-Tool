import type { RegexStructure } from "./nlp-pattern-ast";
import { runWorkerTask } from "./worker-task";

export type PatternWorkerRequest = { kind: "ast"; source: string; flags: string };
export function runRegexStructureWorker(source: string, flags: string, signal?: AbortSignal, timeoutMs = 2000) {
  const request: PatternWorkerRequest = { kind: "ast", source, flags };
  return runWorkerTask<RegexStructure>(
    () => new Worker(new URL("./nlp-pattern.worker.ts", import.meta.url), { type: "module" }),
    request,
    {
      signal,
      timeoutMs,
      cancelled: "模式任务已取消。",
      timedOut: "模式任务超过 2 秒，已终止。请缩小文本、模式集合或表达式嵌套。",
      failed: "模式后台任务失败，请检查输入或重试。",
    },
  );
}
