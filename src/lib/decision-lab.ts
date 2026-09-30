import { useSyncExternalStore } from "react";
import { invokeModelToolchain } from "./model-toolchain-command";
import { writeCriteriaForm, type CriteriaForm } from "./decision-criteria";
import { buildStateFields, newStateField, type DecisionStateField } from "./decision-state";

export type QuestionType = "choice" | "score" | "noul";
export interface DecisionQuestion {
  key: string;
  type: QuestionType;
  instructions: string;
  structuredInstructions: boolean;
  criteria: string;
  criteriaForm?: CriteriaForm;
  criteriaMode?: "form" | "json";
  criteriaByType?: Partial<
    Record<QuestionType, { criteria: string; criteriaForm?: CriteriaForm; criteriaMode?: "form" | "json" }>
  >;
}
export interface DecisionDraft {
  endpoint: string;
  model: string;
  state: string;
  structuredState: boolean;
  stateFields?: DecisionStateField[];
  timeoutSeconds: number;
  questions: DecisionQuestion[];
}
export interface DecisionResponse {
  status: number;
  durationMs: number;
  body: string;
}
export interface DecisionRun {
  id: string;
  createdAt: number;
  draft: DecisionDraft;
  payload: Record<string, unknown>;
  response?: DecisionResponse;
  error?: string;
}
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const description = (v: unknown) => typeof v === "string" || (v !== null && typeof v === "object");
function parse(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}不是有效的 JSON。`);
  }
}
export function buildDecisionQuestion(q: DecisionQuestion): Record<string, unknown> {
  const key = q.key.trim();
  if (!key) throw new Error("问题 ID 必填。");
  const instructions = q.structuredInstructions ? parse(q.instructions, `${key} 的问题`) : q.instructions;
  if (!description(instructions) || (typeof instructions === "string" && !instructions.trim()))
    throw new Error(`${key} 的问题须为非空文本、对象或数组。`);
  const criteriaText =
    q.criteriaForm && q.criteriaMode !== "json" ? writeCriteriaForm(q.type, q.criteriaForm) : q.criteria;
  const criteria = criteriaText.trim() ? parse(criteriaText, `${key} 的 criteria`) : undefined;
  if (
    q.type === "choice" &&
    (!isRecord(criteria) ||
      !Object.keys(criteria).length ||
      Object.keys(criteria).length > 255 ||
      Object.values(criteria).some((v) => v !== null && !description(v)))
  )
    throw new Error(`${key} 的 Choice criteria 须为 1–255 项的对象，值为描述或 null。`);
  if (
    q.type === "score" &&
    (!Array.isArray(criteria) || criteria.length < 2 || criteria.length > 10 || !criteria.every(description))
  )
    throw new Error(`${key} 的 Score criteria 须为 2–10 项的有序描述数组。`);
  if (
    q.type === "noul" &&
    criteria !== undefined &&
    (!isRecord(criteria) ||
      Object.entries(criteria).some(([k, v]) => !["true", "false"].includes(k) || !description(v)))
  )
    throw new Error(`${key} 的 Noul criteria 可留空，或填写只含 true / false 描述的对象。`);
  return { type: q.type, instructions, ...(criteria === undefined ? {} : { criteria }) };
}

export function buildDecisionPayload(draft: DecisionDraft): Record<string, unknown> {
  let url: URL;
  try {
    url = new URL(draft.endpoint.trim());
  } catch {
    throw new Error("请输入完整的 HTTP(S) 接口地址。");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href.length > 4096
  )
    throw new Error("接口地址不得包含凭据、查询参数或片段。");
  if (!draft.model.trim() || draft.model.length > 512) throw new Error("模型 ID 必填，最多 512 个字符。");
  if (!Number.isInteger(draft.timeoutSeconds) || draft.timeoutSeconds < 1 || draft.timeoutSeconds > 300)
    throw new Error("超时须为 1–300 秒的整数。");
  if (!draft.stateFields && !draft.state.trim()) throw new Error("请填写状态。");
  const state = draft.stateFields
    ? buildStateFields(draft.stateFields)
    : draft.structuredState
      ? parse(draft.state, "状态")
      : draft.state;
  if (!description(state)) throw new Error("状态必须为字符串、对象或数组。");
  if (!draft.questions.length || draft.questions.length > 100) throw new Error("每次实验支持 1–100 个问题。");
  const questions: Record<string, unknown> = Object.create(null);
  for (const q of draft.questions) {
    const key = q.key.trim();
    if (!key || Object.hasOwn(questions, key)) throw new Error("问题 ID 必填且不能重复。");
    questions[key] = buildDecisionQuestion(q);
  }
  const payload = { model: draft.model.trim(), state, questions };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 2 * 1024 * 1024)
    throw new Error("请求不得超过 2 MiB。");
  return payload;
}

export function inspectDecisionResponse(run: DecisionRun): { data: Record<string, unknown> | null; issues: string[] } {
  if (!run.response) return { data: null, issues: [] };
  let data: unknown;
  try {
    data = JSON.parse(run.response.body);
  } catch {
    return { data: null, issues: ["响应不是 JSON，请查看原始响应。"] };
  }
  if (!isRecord(data)) return { data: null, issues: ["响应根节点不是对象。"] };
  if (run.response.status < 200 || run.response.status >= 300)
    return { data, issues: [`HTTP ${run.response.status}：请求未成功，请查看原始响应。`] };
  if (!isRecord(data.answers)) return { data, issues: ["响应缺少 answers 对象，无法读取决策。"] };
  const issues: string[] = [];
  for (const q of run.draft.questions) {
    const key = q.key.trim();
    const answer = Object.hasOwn(data.answers, key) ? data.answers[key] : undefined;
    if (!isRecord(answer)) {
      issues.push(`${key}：缺少答案。`);
      continue;
    }
    if (answer.type !== q.type) issues.push(`${key}：返回类型与问题不一致。`);
    if (q.type === "noul") {
      if (!probability(answer.noul)) issues.push(`${key}：noul 缺失或超出 0–1。`);
    } else {
      if (!probability(answer.confidence)) issues.push(`${key}：confidence 缺失或超出 0–1。`);
      const criteria = (run.payload.questions as Record<string, { criteria: unknown }>)[key].criteria;
      const keys = Array.isArray(criteria) ? criteria.map((_, i) => String(i)) : Object.keys(criteria as object);
      const probabilities = answer.probabilities;
      if (
        !isRecord(probabilities) ||
        keys.some((k) => !Object.hasOwn(probabilities, k)) ||
        Object.keys(probabilities).length !== keys.length ||
        Object.values(probabilities).some((v) => !probability(v)) ||
        Math.abs(Object.values(probabilities).reduce<number>((sum, v) => sum + Number(v), 0) - 1) > 0.01
      )
        issues.push(`${key}：概率分布缺失、范围或总和异常。`);
      if (q.type === "choice" && (typeof answer.choice !== "string" || !keys.includes(answer.choice)))
        issues.push(`${key}：choice 不属于请求选项。`);
      if (
        q.type === "score" &&
        (typeof answer.score !== "number" ||
          !Number.isFinite(answer.score) ||
          answer.score < 0 ||
          answer.score > keys.length - 1)
      )
        issues.push(`${key}：score 缺失或超出等级范围。`);
    }
  }
  return { data, issues };
}
export function probability(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
}
export const emptyQuestion = (key = "question_1"): DecisionQuestion => ({
  key,
  type: "noul",
  instructions: "",
  structuredInstructions: false,
  criteria: "",
});
export const initialDecisionDraft = (): DecisionDraft => ({
  endpoint: "https://api.typesafe.ai/v1/systemone",
  model: "jev-latest",
  state: "",
  structuredState: false,
  stateFields: [newStateField()],
  timeoutSeconds: 60,
  questions: [emptyQuestion()],
});

interface LabState {
  draft: DecisionDraft;
  apiKey: string;
  runs: DecisionRun[];
  selected: string | null;
  busy: boolean;
  error: string | null;
  update: (patch: Partial<DecisionDraft>) => void;
  run: () => Promise<void>;
}
// Session memory only: keys, inputs and results are never written to storage.
const listeners = new Set<() => void>();
function set(patch: Partial<LabState> | ((state: LabState) => Partial<LabState>)) {
  session = { ...session, ...(typeof patch === "function" ? patch(session) : patch) };
  listeners.forEach((listener) => listener());
}
const get = () => session;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
let session: LabState = {
  draft: initialDecisionDraft(),
  apiKey: "",
  runs: [],
  selected: null,
  busy: false,
  error: null,
  update: (patch) => set((s) => ({ draft: { ...s.draft, ...patch }, error: null })),
  run: async () => {
    if (get().busy) return;
    const draft = structuredClone(get().draft);
    let payload: Record<string, unknown>;
    try {
      payload = buildDecisionPayload(draft);
    } catch (e) {
      set({ error: String(e instanceof Error ? e.message : e) });
      return;
    }
    const record: DecisionRun = { id: crypto.randomUUID(), createdAt: Date.now(), draft, payload };
    set({ busy: true, error: null });
    try {
      record.response = await invokeModelToolchain<DecisionResponse>("run_decision_experiment", {
        endpoint: draft.endpoint.trim(),
        apiKey: get().apiKey,
        payload,
        timeoutSeconds: draft.timeoutSeconds,
      });
    } catch (e) {
      record.error = e instanceof Error ? e.message : String(e);
    }
    set((s) => ({ runs: [record, ...s.runs].slice(0, 20), selected: record.id, busy: false }));
  },
};
export const useDecisionLab = Object.assign(
  function useDecisionLabState() {
    return useSyncExternalStore(subscribe, get);
  },
  { getState: get, setState: set },
);
