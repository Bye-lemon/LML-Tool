import type { PatternRequest, PatternResult } from "./nlp-pattern";
import type { RegexStructure } from "./nlp-pattern-ast";

export type PatternWorkerRequest =
  | { kind: "match"; request: PatternRequest }
  | { kind: "ast"; source: string; flags: string };
function runTask<T>(message: PatternWorkerRequest, signal?: AbortSignal, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("模式任务已取消。"));
      return;
    }
    const worker = new Worker(new URL("./nlp-pattern.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new Error("模式任务已取消。"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("模式任务超过 2 秒，已终止。请缩小文本、模式集合或表达式嵌套。"));
    }, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ result?: T; error?: string }>) => {
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.result!);
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error("模式后台任务失败，请检查输入或重试。"));
    };
    worker.postMessage(message);
  });
}
export const runPatternWorker = (request: PatternRequest, signal?: AbortSignal, timeoutMs?: number) =>
  runTask<PatternResult>({ kind: "match", request }, signal, timeoutMs);
export const runRegexStructureWorker = (source: string, flags: string, signal?: AbortSignal, timeoutMs?: number) =>
  runTask<RegexStructure>({ kind: "ast", source, flags }, signal, timeoutMs);
