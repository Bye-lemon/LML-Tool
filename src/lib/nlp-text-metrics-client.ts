import { METRIC_LIMITS, type TextMetricRequest, type TextMetricReport } from "./nlp-text-metrics";

export function runTextMetrics(
  request: TextMetricRequest,
  signal?: AbortSignal,
  timeoutMs = METRIC_LIMITS.timeoutMs + 500,
): Promise<TextMetricReport> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("指标计算已取消。"));
      return;
    }
    if (
      [request.before, request.after].some(
        (value) => new TextEncoder().encode(value).length > METRIC_LIMITS.sourceBytes,
      )
    ) {
      reject(new Error("每侧输入最多 64 KiB，请缩小范围。"));
      return;
    }
    const worker = new Worker(new URL("./nlp-text-metrics.worker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const finish = (report?: TextMetricReport, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if (error) reject(new Error(error));
      else if (report) resolve(report);
      else reject(new Error("后台任务未返回有效报告。"));
    };
    const abort = () => finish(undefined, "指标计算已取消。");
    const timer = setTimeout(
      () => finish(undefined, "指标任务超过 3 秒，已终止后台 Worker。请缩小输入或切换词粒度。"),
      timeoutMs,
    );
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ report?: TextMetricReport; error?: string }>) =>
      finish(event.data.report, event.data.error);
    worker.onerror = () => finish(undefined, "指标 Worker 执行失败，请重试。");
    try {
      worker.postMessage(request);
    } catch (cause) {
      finish(undefined, String(cause));
    }
  });
}
