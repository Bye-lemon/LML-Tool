import {
  DATASET_COMPARISON_LIMITS,
  validateDatasetComparison,
  type DatasetComparisonReport,
  type DatasetComparisonRequest,
} from "./nlp-dataset-compare";

export function runDatasetComparison(
  request: DatasetComparisonRequest,
  signal?: AbortSignal,
): Promise<DatasetComparisonReport> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("数据集分析已取消。"));
      return;
    }
    try {
      validateDatasetComparison(request);
    } catch (error) {
      reject(error);
      return;
    }
    const worker = new Worker(new URL("./nlp-dataset-compare.worker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const finish = (report?: DatasetComparisonReport, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if (report) resolve(report);
      else reject(new Error(error || "后台任务未返回有效报告。"));
    };
    const abort = () => finish(undefined, "数据集分析已取消，Worker 已终止。");
    const timer = setTimeout(
      () => finish(undefined, "数据集分析超过 9 秒，Worker 已终止；请缩小样本或扫描预算。"),
      DATASET_COMPARISON_LIMITS.timeoutMs + 1000,
    );
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ report?: DatasetComparisonReport; error?: string }>) =>
      finish(event.data.report, event.data.error);
    worker.onerror = () => finish(undefined, "数据集 Worker 运行失败。");
    try {
      worker.postMessage(request);
    } catch (error) {
      finish(undefined, String(error));
    }
  });
}
