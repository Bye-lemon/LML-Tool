import { createStore, useSelector } from "@tanstack/react-store";
import { wrapSpecta } from "@/lib/command-error";
import { commands as spectaCommands, type Value } from "@/lib/generated/specta-bindings";
import { requireModelToolchainDesktop } from "./model-toolchain-command";
import { writeCriteriaForm, type CriteriaForm } from "./decision-criteria";
import { buildStateFields, newStateField, type DecisionStateField } from "./decision-state";

export type QuestionType = "choice" | "score" | "noul" | "box";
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
  protocol?: "systemone" | "openai";
  images?: { name: string; dataUrl: string; reference?: string }[];
  longContext?: boolean;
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
  if (q.type === "box") return { type: "box", instructions };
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
  const images = draft.images ?? [];
  if (
    images.length > 128 ||
    images.some((image) => !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(image.dataUrl))
  )
    throw new Error("图片须为 PNG、JPEG、WebP 或 GIF 的内联数据，每次最多 128 张。");
  if (draft.protocol !== "openai" && images.some((image) => !/^data:image\/(png|jpeg);base64,/.test(image.dataUrl)))
    throw new Error("Jev 图片仅支持 PNG、JPEG。");
  if (draft.protocol !== "openai" && new Set(images.map((image) => image.reference)).size !== images.length)
    throw new Error("图片引用重复，请重新导入图片。");
  if (draft.questions.some((q) => q.type === "box")) {
    if (draft.protocol === "openai") throw new Error("Decision API 不支持 Box 问题。");
    if (!images.length) throw new Error("Box 问题需要至少一张图片。");
    if (/^jev-1\.(?:[0-9]|1[0-3])(?:\.|$)/.test(draft.model.trim())) throw new Error("Box 需要 Jev 1.14 或更新版本。");
  }
  if (!draft.stateFields && !draft.state.trim() && !images.length) throw new Error("请填写状态。");
  const imageOnly =
    images.length > 0 &&
    (draft.stateFields
      ? draft.stateFields.every((field) => !field.name.trim() && !field.value.trim())
      : !draft.state.trim());
  const state = imageOnly
    ? ""
    : draft.stateFields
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
  const payload =
    draft.protocol === "openai"
      ? {
          model: draft.model.trim(),
          input: images.length
            ? [
                {
                  role: "user",
                  content: [
                    { type: "input_text", text: typeof state === "string" ? state : JSON.stringify(state) },
                    ...images.map((image) => ({ type: "input_image", image_url: image.dataUrl })),
                  ],
                },
              ]
            : typeof state === "string"
              ? state
              : JSON.stringify(state),
          questions: Object.entries(questions).map(([name, raw]) => {
            const q = raw as { type: QuestionType; instructions: unknown; criteria?: unknown };
            let instructions = typeof q.instructions === "string" ? q.instructions : JSON.stringify(q.instructions);
            if (q.type === "noul") {
              if (q.criteria) instructions += `\n判定标准：${JSON.stringify(q.criteria)}`;
              return { name, type: "predicate", instructions };
            }
            if (q.type === "choice") {
              const entries = Object.entries(q.criteria as Record<string, unknown>);
              if (entries.length < 2) throw new Error(`${name} 的 Choice 至少需要 2 个选项。`);
              return {
                name,
                type: "choice",
                instructions,
                choices: entries.map(([value, detail]) => ({
                  value,
                  ...(detail === null
                    ? {}
                    : { description: typeof detail === "string" ? detail : JSON.stringify(detail) }),
                })),
              };
            }
            return {
              name,
              type: "score",
              instructions,
              levels: (q.criteria as unknown[]).map((detail) => ({
                label: typeof detail === "string" ? detail : JSON.stringify(detail),
              })),
            };
          }),
        }
      : {
          model: draft.model.trim(),
          state: images.length ? { context: state, images: images.map((image) => image.reference) } : state,
          questions,
          ...(images.length
            ? {
                assets: Object.fromEntries(
                  images.map((image) => {
                    if (!image.reference || !/^[a-zA-Z0-9_-]{8,128}$/.test(image.reference))
                      throw new Error("图片引用无效，请重新导入图片。");
                    return [
                      image.reference,
                      {
                        type: "image",
                        format: image.dataUrl.startsWith("data:image/png") ? "png" : "jpeg",
                        data_base64: image.dataUrl.split(",")[1],
                      },
                    ];
                  }),
                ),
              }
            : {}),
        };
  const limit = draft.protocol === "openai" ? 2 : 32;
  if (new TextEncoder().encode(JSON.stringify(payload)).length > limit * 1024 * 1024)
    throw new Error(`请求不得超过 ${limit} MiB。`);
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
  if (run.draft.protocol === "openai") {
    if (!Array.isArray(data.answers)) return { data, issues: ["响应缺少 answers 数组，无法读取决策。"] };
    const answers: Record<string, unknown> = Object.create(null);
    const issues: string[] = [];
    data.answers.forEach((answer, index) => {
      const expected = run.draft.questions[index]?.key.trim();
      if (!expected || !isRecord(answer)) {
        issues.push("答案数量或格式异常。");
        return;
      }
      if (answer.name !== expected) issues.push(`${expected}：返回问题名称与请求不一致。`);
      if (answer.type === "refusal") {
        answers[expected] = answer;
        issues.push(`${expected}：模型拒绝回答。`);
        return;
      }
      const probabilities: Record<string, unknown> = Object.create(null);
      const legend: Record<string, unknown> = Object.create(null);
      if (Array.isArray(answer.probabilities))
        for (const item of answer.probabilities) {
          if (!isRecord(item)) continue;
          if (Object.hasOwn(probabilities, String(item.value))) issues.push(`${expected}：概率分布含重复选项。`);
          probabilities[String(item.value)] = item.probability;
          if (typeof item.label === "string") legend[String(item.value)] = item.label;
        }
      answers[expected] = {
        ...answer,
        type: answer.type === "predicate" ? "noul" : answer.type,
        noul: answer.probability,
        probabilities,
        legend,
      };
    });
    const normalized = { ...data, answers };
    const validation = inspectDecisionResponse({
      ...run,
      draft: { ...run.draft, protocol: "systemone" },
      payload: {
        questions: Object.fromEntries(run.draft.questions.map((q) => [q.key.trim(), buildDecisionQuestion(q)])),
      },
      response: { ...run.response, body: JSON.stringify(normalized) },
    });
    return {
      data: normalized,
      issues: [
        ...issues,
        ...validation.issues.filter(
          (issue) =>
            !run.draft.questions.some(
              (q) =>
                isRecord(answers[q.key.trim()]) &&
                (answers[q.key.trim()] as Record<string, unknown>).type === "refusal" &&
                issue.startsWith(`${q.key.trim()}：`),
            ),
        ),
      ],
    };
  }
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
    } else if (q.type === "box") {
      if (!probability(answer.confidence)) issues.push(`${key}：confidence 缺失或超出 0–1。`);
      if (!validDecisionBox(answer.box)) issues.push(`${key}：Box 坐标缺失、越界或边界顺序错误。`);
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
export function validDecisionBox(
  value: unknown,
): value is { left: number; right: number; top: number; bottom: number } {
  return (
    isRecord(value) &&
    probability(value.left) &&
    probability(value.right) &&
    probability(value.top) &&
    probability(value.bottom) &&
    value.left < value.right &&
    value.top < value.bottom
  );
}
export const emptyQuestion = (key = "question_1"): DecisionQuestion => ({
  key,
  type: "noul",
  instructions: "",
  structuredInstructions: false,
  criteria: "",
});
export const initialDecisionDraft = (protocol: "systemone" | "openai" = "systemone"): DecisionDraft => ({
  protocol,
  endpoint: protocol === "openai" ? "https://api.openai.com/v1/decisions" : "https://api.typesafe.ai/v1/systemone",
  model: protocol === "openai" ? "gpt-6-luna" : "jev-1.14.0",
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
function createDecisionLab(protocol: "systemone" | "openai") {
  function set(patch: Partial<LabState> | ((state: LabState) => Partial<LabState>)) {
    store.setState((session) => ({ ...session, ...(typeof patch === "function" ? patch(session) : patch) }));
  }
  const get = () => store.get();
  const store = createStore<LabState>({
    draft: initialDecisionDraft(protocol),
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
        record.response = (await (requireModelToolchainDesktop(),
        wrapSpecta(
          spectaCommands.runDecisionExperiment(
            draft.endpoint.trim(),
            get().apiKey,
            payload as Value,
            draft.timeoutSeconds,
            draft.protocol !== "openai" ? (draft.longContext ?? false) : null,
          ),
        ))) as DecisionResponse;
      } catch (e) {
        record.error = e instanceof Error ? e.message : String(e);
      }
      set((s) => ({ runs: [record, ...s.runs].slice(0, 20), selected: record.id, busy: false }));
    },
  });
  return Object.assign(
    function useDecisionLabState() {
      return useSelector(store);
    },
    { getState: get, setState: set },
  );
}
export const useDecisionLab = createDecisionLab("systemone");
export const useOpenAIDecisionLab = createDecisionLab("openai");
