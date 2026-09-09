import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import type { VectorAnalysis, VectorCollection, VectorSearch } from "./nlp-vector-lab";
import type { EvaluationRun, EvaluationQuery } from "./nlp-retrieval-evaluation";

export type SearchSnapshot = {
  id?: string;
  createdAt?: string;
  collection: VectorCollection;
  query: string;
  topK: number;
  threshold: number;
  label: string;
  groupField?: string;
  vector: number[];
  inferenceMs: number;
  totalMs?: number;
  timings?: Record<string, number | boolean>;
  tokens: number;
  usedTokens: number;
  result: VectorSearch;
  textByReference?: boolean;
  filterValue?: string | number | boolean | null;
};
export type LabDraft = {
  tab: "models" | "build" | "analysis" | "search" | "evaluation";
  source: "hf-mirror" | "huggingface";
  model: string;
  format: "lines" | "jsonl";
  name: string;
  filename: string;
  truncation: boolean;
  queryTruncation: boolean;
  collectionId: string;
  topK: string;
  threshold: string;
  label: string;
  groupField: string;
  corpusText: string;
  queryText: string;
  analysisSampleSize: string;
  analysisSeed: string;
  analysisStratified: boolean;
  analysisNeighborScope: "full" | "sample";
};
type ExperimentData = {
  version: 1;
  draft: LabDraft;
  reports: Record<string, VectorAnalysis>;
  searches: SearchSnapshot[];
  evaluation: {
    name: string;
    queries: EvaluationQuery[];
    runs: EvaluationRun[];
    collectionIds?: string[];
    topK?: string;
    threshold?: string;
    allowTruncation?: boolean;
  };
};
const initialData = (): ExperimentData => ({
  version: 1,
  draft: {
    tab: "models",
    source: "hf-mirror",
    model: "",
    format: "lines",
    name: "",
    filename: "",
    truncation: false,
    queryTruncation: false,
    collectionId: "",
    topK: "10",
    threshold: "-1",
    label: "",
    groupField: "label",
    corpusText: "",
    queryText: "",
    analysisSampleSize: "768",
    analysisSeed: "42",
    analysisStratified: false,
    analysisNeighborScope: "full",
  },
  reports: {},
  searches: [],
  evaluation: { name: "", queries: [], runs: [] },
});
let state = { data: initialData(), hydrated: false, saving: false, error: "" };
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let writeQueue = Promise.resolve();
const pendingDraftFields = new Set<keyof LabDraft>();
let persistenceReady = false;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
export function getEmbeddingExperiments() {
  return state.data;
}
export async function loadEmbeddingExperiments(retry = false) {
  if (state.hydrated && !retry) return;
  if (loading) return loading;
  if (!isTauri()) {
    state = { ...state, hydrated: true };
    publish();
    return;
  }
  loading = invoke<ExperimentData | null>("nlp_vector_state_load")
    .then((saved) => {
      if (
        saved != null &&
        !(
          saved.version === 1 &&
          saved.draft &&
          saved.reports &&
          saved.evaluation &&
          Array.isArray(saved.searches) &&
          Array.isArray(saved.evaluation.queries) &&
          Array.isArray(saved.evaluation.runs)
        )
      )
        throw new Error("记录格式无法识别，已停止自动覆盖，请导出当前实验并检查数据库备份。");
      if (saved?.version === 1 && saved.draft && saved.reports && saved.evaluation && Array.isArray(saved.searches)) {
        const defaults = initialData();
        state = {
          ...state,
          data: {
            ...defaults,
            ...saved,
            draft: {
              ...defaults.draft,
              ...saved.draft,
              ...(retry
                ? state.data.draft
                : Object.fromEntries([...pendingDraftFields].map((key) => [key, state.data.draft[key]]))),
            },
            ...(retry
              ? {
                  reports: { ...saved.reports, ...state.data.reports },
                  searches: [
                    ...state.data.searches,
                    ...saved.searches.filter(
                      (entry) => !state.data.searches.some((current) => current.id === entry.id),
                    ),
                  ].slice(0, 30),
                  evaluation: {
                    ...(state.data.evaluation.queries.length ? state.data.evaluation : saved.evaluation),
                    runs: [
                      ...state.data.evaluation.runs,
                      ...saved.evaluation.runs.filter(
                        (run) => !state.data.evaluation.runs.some((current) => current.id === run.id),
                      ),
                    ].slice(0, 12),
                  },
                }
              : {}),
          },
        };
      }
      state = { ...state, hydrated: true, error: "" };
      persistenceReady = true;
      pendingDraftFields.clear();
      publish();
    })
    .catch((error) => {
      state = { ...state, hydrated: true, error: `实验记录读取失败：${String(error)}` };
      publish();
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}
export function useEmbeddingExperiments() {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    void loadEmbeddingExperiments();
  }, []);
  return value;
}
export function updateEmbeddingExperiments(update: (data: ExperimentData) => ExperimentData) {
  state = { ...state, data: update(state.data) };
  publish();
  clearTimeout(saveTimer);
  if (isTauri() && state.hydrated)
    saveTimer = setTimeout(() => {
      void flushEmbeddingExperiments();
    }, 500);
}
export function setLabDraft<K extends keyof LabDraft>(
  key: K,
  value: LabDraft[K] | ((current: LabDraft[K]) => LabDraft[K]),
) {
  if (!state.hydrated) pendingDraftFields.add(key);
  updateEmbeddingExperiments((data) => ({
    ...data,
    draft: { ...data.draft, [key]: typeof value === "function" ? value(data.draft[key]) : value },
  }));
}
export function saveAnalysisReport(key: string, report: VectorAnalysis) {
  updateEmbeddingExperiments((data) => ({
    ...data,
    reports: Object.fromEntries(
      [...Object.entries(data.reports).filter(([id]) => id !== key), [key, report]].slice(-6),
    ),
  }));
}
export function saveSearchSnapshot(result: SearchSnapshot) {
  const saved = { ...result, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  updateEmbeddingExperiments((data) => ({ ...data, searches: [saved, ...data.searches].slice(0, 30) }));
  return saved;
}
export async function flushEmbeddingExperiments() {
  clearTimeout(saveTimer);
  if (!isTauri() || !state.hydrated || !persistenceReady) return;
  const data = structuredClone(state.data);
  // Text lives in immutable collections. Keep the experiment log compact without truncating sources.
  data.searches = data.searches.map((entry) => ({
    ...entry,
    textByReference: true,
    result: { ...entry.result, hits: entry.result.hits.map((hit) => ({ ...hit, text: "" })) },
  }));
  Object.values(data.reports).forEach((report) => {
    report.projection.allPoints = report.projection.allPoints?.map((point) => ({
      line: point.line,
      text: "",
      label: point.label,
      x: point.x,
      y: point.y,
      z: point.z,
      density: point.density,
      hub: point.hub,
      outlier: point.outlier,
      robustScore: point.robustScore,
    }));
  });
  state = { ...state, saving: true };
  publish();
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      try {
        await invoke("nlp_vector_state_save", { value: data });
        state = { ...state, saving: false, error: "" };
      } catch (error) {
        state = { ...state, saving: false, error: `实验记录保存失败：${String(error)}。当前结果仍可导出。` };
      }
      publish();
    });
  return writeQueue;
}

type LabTask = {
  running: boolean;
  detail: string;
  progress?: number;
  error: string;
  committing: boolean;
  revision: number;
};
let task: LabTask = { running: false, detail: "", error: "", committing: false, revision: 0 };
let controller: AbortController | null = null;
const taskListeners = new Set<() => void>();
function updateTask(value: Partial<LabTask>) {
  task = { ...task, ...value };
  taskListeners.forEach((fn) => fn());
}
const subscribeTask = (fn: () => void) => {
  taskListeners.add(fn);
  return () => {
    taskListeners.delete(fn);
  };
};
const taskSnapshot = () => task;
export function useEmbeddingLabTask() {
  return useSyncExternalStore(subscribeTask, taskSnapshot, taskSnapshot);
}
export function setLabTaskDetail(detail: string) {
  updateTask({ detail });
}
export function setLabTaskCommitting(committing: boolean) {
  updateTask({ committing });
}
export function labTaskProgress(detail: string, completed?: number, total?: number) {
  updateTask({ detail, progress: total ? (completed ?? 0) / total : undefined });
}
export function cancelEmbeddingLabTask() {
  if (!task.committing) controller?.abort();
}
export async function runEmbeddingLabTask(action: (signal: AbortSignal) => Promise<void>) {
  if (controller) return;
  controller = new AbortController();
  updateTask({ running: true, detail: "准备任务…", error: "", progress: undefined });
  try {
    await action(controller.signal);
  } catch (error) {
    updateTask(
      controller.signal.aborted
        ? { detail: "任务已取消；已保存的完整实验保留。" }
        : { detail: "任务未完成", error: String(error).replace(/^Error: /, "") },
    );
  } finally {
    controller = null;
    updateTask({ running: false, committing: false, progress: undefined, revision: task.revision + 1 });
    await flushEmbeddingExperiments();
  }
}
