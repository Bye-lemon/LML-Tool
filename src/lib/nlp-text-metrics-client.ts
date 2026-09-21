import { METRIC_LIMITS, type TextMetricReport, type TextMetricRequest } from "./nlp-text-metrics";
import { runWorkerTask } from "./worker-task";

export async function runTextMetrics(
  request: TextMetricRequest,
  signal?: AbortSignal,
  timeoutMs = METRIC_LIMITS.timeoutMs + 500,
): Promise<TextMetricReport> {
  if (signal?.aborted) throw new Error("指标计算已取消。");
  if (
    [request.before, request.after].some((value) => new TextEncoder().encode(value).length > METRIC_LIMITS.sourceBytes)
  )
    throw new Error("每侧输入最多 64 KiB，请缩小范围。");
  return runWorkerTask(
    () => new Worker(new URL("./nlp-text-metrics.worker.ts", import.meta.url), { type: "module" }),
    request,
    {
      signal,
      timeoutMs,
      resultKey: "report",
      cancelled: "指标计算已取消。",
      timedOut: "指标任务超过 3 秒，已终止后台 Worker。请缩小输入或切换词粒度。",
      failed: "指标 Worker 执行失败，请重试。",
    },
  );
}
