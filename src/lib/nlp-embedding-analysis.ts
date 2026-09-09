import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { getEmbeddingExperiments, saveAnalysisReport } from "./nlp-embedding-experiments";
import type { VectorAnalysis } from "./nlp-vector-lab";

export type AnalysisSettings = {
  sampleSize: number;
  seed: number;
  groupField: string;
  stratified: boolean;
  neighborScope: "full" | "sample";
};
export const analysisKey = (id: string, settings: AnalysisSettings) => `${id}::${JSON.stringify(settings)}`;
type Status = { running: boolean; error: string };
const idle: Status = { running: false, error: "" };
let states: Record<string, Status> = {};
const pending = new Map<string, Promise<VectorAnalysis>>();
let queue: Promise<unknown> = Promise.resolve();
const invalidated = new Set<string>();
export function invalidateVectorAnalysis(id: string) {
  invalidated.add(id);
}
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => states;
function setStatus(key: string, value: Status) {
  states = { ...states, [key]: value };
  listeners.forEach((fn) => fn());
}
export function useVectorAnalysisStatus(key: string) {
  return useSyncExternalStore(subscribe, snapshot, snapshot)[key] ?? idle;
}
export function requestVectorAnalysis(id: string, settings: AnalysisSettings, force = false): Promise<VectorAnalysis> {
  const key = analysisKey(id, settings);
  const reject = (message: string) => {
    setStatus(key, { running: false, error: message });
    return Promise.reject<VectorAnalysis>(new Error(message));
  };
  if (
    !Number.isInteger(settings.sampleSize) ||
    settings.sampleSize < 3 ||
    settings.sampleSize > 2048 ||
    !Number.isSafeInteger(settings.seed) ||
    settings.seed < 0
  )
    return reject("分析样本量为 3–2048 的整数，种子为非负安全整数。");
  const existing = pending.get(key);
  if (existing) return existing;
  const cached = getEmbeddingExperiments().reports[key];
  if (!force && cached) return Promise.resolve(cached);
  if (invalidated.has(id)) return reject("向量库已删除，请刷新库列表。");
  if (pending.size >= 3) return reject("已有 3 个分析任务运行或排队，请等待完成。");
  setStatus(key, { running: true, error: "" });
  const task = queue
    .catch(() => {})
    .then(() => {
      if (invalidated.has(id)) throw new Error("向量库已删除，忽略待分析任务。");
      return invoke<VectorAnalysis>("nlp_vector_analyze", { id, options: settings });
    })
    .then((report) => {
      if (invalidated.has(id)) throw new Error("向量库已删除，忽略分析结果。");
      saveAnalysisReport(key, report);
      setStatus(key, { running: false, error: "" });
      return report;
    })
    .catch((error) => {
      setStatus(key, { running: false, error: String(error) });
      throw error;
    })
    .finally(() => pending.delete(key));
  pending.set(key, task);
  queue = task.catch(() => {});
  return task;
}
