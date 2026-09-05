import {
  validateEvaluationRequest,
  type EvaluationCase,
  type EvaluationOutcome,
  type EvaluationReport,
  type EvaluationRequest,
  type EvaluationRow,
  type EvaluationRule,
  type EvaluationSettings,
} from "./nlp-pattern-evaluation";

type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">;
type WorkerFactory = () => WorkerLike;
export type EvaluationProgress = { complete: number; total: number; row: EvaluationRow };
const createWorker: WorkerFactory = () =>
  new Worker(new URL("./nlp-pattern-evaluation.worker.ts", import.meta.url), { type: "module" });

/** One hot worker, one message at a time; kill and replace after a non-cooperative regex times out. */
export async function runPatternEvaluation(
  request: EvaluationRequest,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: EvaluationProgress) => void;
    workerFactory?: WorkerFactory;
  } = {},
): Promise<EvaluationReport> {
  validateEvaluationRequest(request);
  const { signal, onProgress, workerFactory = createWorker } = options;
  const start = performance.now();
  const deadline = start + request.settings.totalBudgetMs;
  let worker: WorkerLike | null = null;
  let serial = 0;
  let outputSpans = 0;
  let outputExhausted = false;
  let stopPending: (() => void) | null = null;
  const abortError = () => new DOMException("数据集评测已取消。", "AbortError");
  const discard = () => {
    worker?.terminate();
    worker = null;
  };
  const abort = () => {
    stopPending?.();
    discard();
  };
  signal?.addEventListener("abort", abort, { once: true });
  const rows: EvaluationRow[] = [];
  const unavailable = (error = "整批时间预算已用完，本条尚未执行。") => ({ status: "not-run", error }) as const;

  async function ensureWorker() {
    if (worker) return;
    if (signal?.aborted) throw abortError();
    const next = workerFactory();
    worker = next;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        stopPending = null;
      };
      const timer = setTimeout(
        () => {
          cleanup();
          discard();
          reject(new Error("评测 Worker 未在启动预算内就绪。"));
        },
        Math.max(1, Math.min(10000, deadline - performance.now())),
      );
      stopPending = () => {
        cleanup();
        reject(abortError());
      };
      next.onmessage = (event: MessageEvent<{ kind: string }>) => {
        if (event.data.kind === "ready") {
          cleanup();
          resolve();
        }
      };
      next.onerror = () => {
        cleanup();
        discard();
        reject(new Error("评测 Worker 启动失败。"));
      };
    });
  }
  async function execute(
    sample: EvaluationCase,
    rule: EvaluationRule,
    settings: EvaluationSettings,
  ): Promise<EvaluationOutcome> {
    if (signal?.aborted) throw abortError();
    if (outputExhausted) return unavailable("整批结果已达到 100,000 个跨度的内存预算，本条尚未执行。");
    if (performance.now() >= deadline) return unavailable();
    try {
      await ensureWorker();
    } catch (error) {
      if (signal?.aborted) throw abortError();
      return { status: "not-run", error: error instanceof Error ? error.message : String(error) };
    }
    if (signal?.aborted) throw abortError();
    if (!worker || performance.now() >= deadline) return unavailable();
    const next = worker;
    const id = ++serial;
    const budget = Math.max(1, Math.min(settings.caseTimeoutMs, deadline - performance.now()));
    return new Promise<EvaluationOutcome>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        stopPending = null;
      };
      const timer = setTimeout(() => {
        cleanup();
        discard();
        resolve({
          status: "timeout",
          error: `本条规则任务超过 ${Math.round(budget)} ms，Worker 已终止；没有把超时作为空预测。`,
        });
      }, budget);
      stopPending = () => {
        cleanup();
        reject(abortError());
      };
      next.onmessage = (event: MessageEvent<{ kind: string; id: number; result: EvaluationOutcome }>) => {
        if (event.data.kind !== "result" || event.data.id !== id) return;
        cleanup();
        const result = event.data.result;
        if (result.status === "ok") {
          outputSpans += result.gold.length + result.predictions.length;
          if (outputSpans > 100000) {
            outputExhausted = true;
            resolve({ status: "limit", error: "整批结果超过 100,000 个跨度；本条未使用部分结果评分。" });
            return;
          }
        }
        resolve(result);
      };
      next.onerror = () => {
        cleanup();
        discard();
        resolve({ status: "match-error", error: "评测 Worker 意外失败，本条未计入匹配指标。" });
      };
      try {
        next.postMessage({ id, sample, rule, settings });
      } catch (error) {
        cleanup();
        discard();
        resolve({ status: "input-error", error: error instanceof Error ? error.message : String(error) });
      }
    });
  }
  try {
    for (const sample of request.cases) {
      if (signal?.aborted) throw abortError();
      const current = await execute(sample, request.current, request.settings);
      const baseline = request.baseline ? await execute(sample, request.baseline, request.settings) : undefined;
      const row = { sample, current, ...(baseline ? { baseline } : {}) };
      rows.push(row);
      onProgress?.({ complete: rows.length, total: request.cases.length, row });
    }
    const configuration = {
      current: request.current,
      baseline: request.baseline,
      settings: request.settings,
      manifest: request.manifest,
    };
    return {
      schema: "lml-pattern-evaluation",
      version: 1,
      engineVersion: 1,
      createdAt: new Date().toISOString(),
      request: configuration,
      rows,
      elapsedMs: performance.now() - start,
    };
  } finally {
    signal?.removeEventListener("abort", abort);
    stopPending = null;
    discard();
  }
}
