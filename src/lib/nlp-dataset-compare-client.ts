import {
  DATASET_COMPARISON_LIMITS,
  validateDatasetComparison,
  type DatasetComparisonReport,
  type DatasetComparisonRequest,
} from "./nlp-dataset-compare";
import { runWorkerTask } from "./worker-task";

export async function runDatasetComparison(
  request: DatasetComparisonRequest,
  signal?: AbortSignal,
): Promise<DatasetComparisonReport> {
  if (signal?.aborted) throw new Error("数据集分析已取消。");
  validateDatasetComparison(request);
  return runWorkerTask(
    () => new Worker(new URL("./nlp-dataset-compare.worker.ts", import.meta.url), { type: "module" }),
    request,
    {
      signal,
      timeoutMs: DATASET_COMPARISON_LIMITS.timeoutMs + 1000,
      resultKey: "report",
      cancelled: "数据集分析已取消，Worker 已终止。",
      timedOut: "数据集分析超过 9 秒，Worker 已终止；请缩小样本或扫描预算。",
      failed: "数据集 Worker 运行失败。",
    },
  );
}
