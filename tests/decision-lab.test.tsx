import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DecisionQuestionEditor } from "@/components/DecisionQuestionEditor";
import DecisionLabPage from "@/pages/DecisionLabPage";
import {
  buildDecisionPayload,
  initialDecisionDraft,
  inspectDecisionResponse,
  useDecisionLab,
  type DecisionDraft,
  type DecisionRun,
} from "@/lib/decision-lab";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/model-toolchain-command", () => ({ invokeModelToolchain: api }));
const draft = (): DecisionDraft => ({
  ...initialDecisionDraft(),
  state: '{"text":"待评估内容"}',
  structuredState: true,
  questions: [
    {
      key: "class",
      type: "choice",
      instructions: "类别？",
      structuredInstructions: false,
      criteria: '{"a":null,"b":{"rule":"说明"}}',
    },
    {
      key: "rating",
      type: "score",
      instructions: '{"question":"程度？"}',
      structuredInstructions: true,
      criteria: '["低","中","高"]',
    },
    { key: "valid", type: "noul", instructions: "有效？", structuredInstructions: false, criteria: "" },
  ],
});
const body = {
  model: "jev-version",
  answers: {
    class: { type: "choice", choice: "a", probabilities: { a: 0.8, b: 0.2 }, confidence: 0.5 },
    rating: {
      type: "score",
      score: 1.2,
      probabilities: { "0": 0, "1": 0.8, "2": 0.2 },
      confidence: 0.7,
      legend: { "0": "低", "1": "中", "2": "高" },
    },
    valid: { type: "noul", noul: 0.9 },
  },
};
function run(responseBody: unknown = body): DecisionRun {
  const config = draft();
  return {
    id: "test",
    createdAt: 0,
    draft: config,
    payload: buildDecisionPayload(config),
    response: { status: 200, durationMs: 12, body: JSON.stringify(responseBody) },
  };
}
beforeEach(() => {
  cleanup();
  api.mockReset();
  useDecisionLab.setState({
    draft: initialDecisionDraft(),
    apiKey: "",
    runs: [],
    selected: null,
    busy: false,
    error: null,
  });
});
describe("Jev contract", () => {
  it("preserves mixed questions, structured descriptions and state", () => {
    const payload = buildDecisionPayload(draft());
    expect(payload.state).toEqual({ text: "待评估内容" });
    expect(payload.questions).toEqual({
      class: { type: "choice", instructions: "类别？", criteria: { a: null, b: { rule: "说明" } } },
      rating: { type: "score", instructions: { question: "程度？" }, criteria: ["低", "中", "高"] },
      valid: { type: "noul", instructions: "有效？" },
    });
  });
  it("rejects duplicate ids, invalid levels, state primitives and credential URLs", () => {
    const config = draft();
    config.questions[1].key = "class";
    expect(() => buildDecisionPayload(config)).toThrow("重复");
    config.questions = [{ ...draft().questions[1], criteria: '["one"]' }];
    expect(() => buildDecisionPayload(config)).toThrow("2–10");
    expect(() => buildDecisionPayload({ ...draft(), state: "false" })).toThrow("字符串、对象或数组");
    expect(() => buildDecisionPayload({ ...draft(), endpoint: "https://u:secret@host/v1" })).toThrow("凭据");
  });
  it("distinguishes valid answers, missing answers, malformed distributions and HTTP failures", () => {
    expect(inspectDecisionResponse(run()).issues).toEqual([]);
    expect(inspectDecisionResponse(run({ answers: { valid: { type: "noul", noul: 2 } } })).issues).toHaveLength(3);
    const malformed = structuredClone(body);
    malformed.answers.class.probabilities.a = 0.3;
    expect(inspectDecisionResponse(run(malformed)).issues.join()).toContain("总和异常");
    const failure = run();
    failure.response!.status = 401;
    expect(inspectDecisionResponse(failure).issues[0]).toContain("HTTP 401");
    failure.response!.body = "<html>gateway error</html>";
    expect(inspectDecisionResponse(failure).issues[0]).toContain("不是 JSON");
  });
  it("sends one exact request and keeps immutable history without API keys", async () => {
    let finish!: (v: unknown) => void;
    api.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    useDecisionLab.setState({ draft: draft(), apiKey: "key-secret" });
    const pending = useDecisionLab.getState().run();
    await useDecisionLab.getState().run();
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][1]).toMatchObject({
      endpoint: "https://api.typesafe.ai/v1/systemone",
      apiKey: "key-secret",
    });
    useDecisionLab.getState().update({ state: "changed" });
    finish({ status: 200, durationMs: 12, body: JSON.stringify(body) });
    await pending;
    expect(useDecisionLab.getState().runs[0].draft.state).toBe(draft().state);
    expect(JSON.stringify(useDecisionLab.getState().runs)).not.toContain("key-secret");
  });
  it("runs from the page and shows missing usage rather than zero", async () => {
    useDecisionLab.setState({ draft: draft() });
    api.mockResolvedValue({ status: 200, durationMs: 12, body: JSON.stringify(body) });
    render(<DecisionLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
    await waitFor(() => expect(screen.getByText("90.00%")).toBeInTheDocument());
    expect(screen.getByText(/输入 Token：未返回/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("状态 · state"), { target: { value: "changed" } });
    fireEvent.click(screen.getByRole("button", { name: "加载此记录到编辑区" }));
    expect(screen.getByLabelText("状态 · state")).toHaveValue(draft().state);
  });
});

function FormHarness() {
  const lab = useDecisionLab();
  return (
    <DecisionQuestionEditor
      question={lab.draft.questions[0]}
      index={0}
      disabled={false}
      onChange={(patch) => lab.update({ questions: [{ ...lab.draft.questions[0], ...patch }] })}
    />
  );
}

describe("decision question forms", () => {
  it("edits all three types, preserves per-type drafts and serializes the form", () => {
    render(<FormHarness />);
    useDecisionLab.getState().update({ state: "用户输入" });
    fireEvent.change(screen.getByLabelText("要判断什么是否成立？"), { target: { value: "是否满足条件？" } });
    fireEvent.change(screen.getByLabelText("什么情况算“是”？"), { target: { value: "满足条件" } });
    fireEvent.click(screen.getByRole("button", { name: /类别选择/ }));
    fireEvent.change(screen.getByLabelText("选项 1 名称"), { target: { value: "a" } });
    fireEvent.change(screen.getByLabelText("选项 2 名称"), { target: { value: "b" } });
    fireEvent.change(screen.getByLabelText("选项 2 说明（可选）"), { target: { value: "第二种情况" } });
    const payload = () => buildDecisionPayload(useDecisionLab.getState().draft);
    expect(payload().questions).toEqual({
      question_1: { type: "choice", instructions: "是否满足条件？", criteria: { a: null, b: "第二种情况" } },
    });
    fireEvent.click(screen.getByRole("button", { name: /等级评分/ }));
    fireEvent.change(screen.getByLabelText("等级 0 判定说明"), { target: { value: "低" } });
    fireEvent.change(screen.getByLabelText("等级 1 判定说明"), { target: { value: "高" } });
    fireEvent.click(screen.getByRole("button", { name: "上移等级 1" }));
    expect((payload().questions as Record<string, { criteria: string[] }>).question_1.criteria).toEqual(["高", "低"]);
    fireEvent.click(screen.getByRole("button", { name: /是非判断/ }));
    expect(screen.getByLabelText("什么情况算“是”？")).toHaveValue("满足条件");
    fireEvent.click(screen.getByRole("button", { name: /类别选择/ }));
    expect(screen.getByLabelText("选项 2 说明（可选）")).toHaveValue("第二种情况");
    fireEvent.click(screen.getByRole("button", { name: "高级 JSON" }));
    expect(JSON.parse((screen.getByLabelText("判定标准 · criteria（JSON）") as HTMLTextAreaElement).value)).toEqual({
      a: null,
      b: "第二种情况",
    });
    fireEvent.click(screen.getByRole("button", { name: "使用表单" }));
    expect(screen.getByLabelText("选项 1 名称")).toHaveValue("a");
  });
  it("keeps structured JSON intact and rejects duplicate options without switching modes", () => {
    useDecisionLab.setState({ draft: { ...draft(), questions: [draft().questions[0]] } });
    render(<FormHarness />);
    const original = (screen.getByLabelText("判定标准 · criteria（JSON）") as HTMLTextAreaElement).value;
    fireEvent.click(screen.getByRole("button", { name: "使用表单" }));
    expect(screen.getByRole("alert")).toHaveTextContent("原内容已保留");
    expect(screen.getByLabelText("判定标准 · criteria（JSON）")).toHaveValue(original);
    fireEvent.change(screen.getByLabelText("判定标准 · criteria（JSON）"), {
      target: { value: '{"a":null,"b":null}' },
    });
    fireEvent.click(screen.getByRole("button", { name: "使用表单" }));
    fireEvent.change(screen.getByLabelText("选项 2 名称"), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "高级 JSON" }));
    expect(screen.getByRole("alert")).toHaveTextContent("不能重复");
    expect(screen.getByLabelText("选项 2 名称")).toHaveValue("a");
    expect(() => buildDecisionPayload(useDecisionLab.getState().draft)).toThrow("不能重复");
  });
  it("creates questions in a modal, validates before saving, and cancels edits", () => {
    render(<DecisionLabPage />);
    expect(screen.queryByLabelText("要判断什么是否成立？")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "添加问题" }));
    fireEvent.click(screen.getByRole("button", { name: "保存问题" }));
    expect(screen.getByRole("alert")).toHaveTextContent("非空文本");
    expect(useDecisionLab.getState().draft.questions).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("要判断什么是否成立？"), { target: { value: "是否满足条件？" } });
    fireEvent.click(screen.getByRole("button", { name: "保存问题" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useDecisionLab.getState().draft.questions.map((q) => q.key)).toEqual(["question_1", "question_2"]);
    fireEvent.click(screen.getByRole("button", { name: "编辑问题 2" }));
    fireEvent.change(screen.getByLabelText("要判断什么是否成立？"), { target: { value: "取消的修改" } });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(useDecisionLab.getState().draft.questions[1].instructions).toBe("是否满足条件？");
    fireEvent.click(screen.getByRole("button", { name: "添加问题" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(useDecisionLab.getState().draft.questions).toHaveLength(2);
  });
  it("saves edits and rejects duplicate question IDs inside the modal", () => {
    useDecisionLab.setState({ draft: draft() });
    render(<DecisionLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "编辑问题 3" }));
    fireEvent.change(screen.getByLabelText("问题 ID"), { target: { value: "class" } });
    fireEvent.click(screen.getByRole("button", { name: "保存问题" }));
    expect(screen.getByRole("alert")).toHaveTextContent("不能重复");
    fireEvent.change(screen.getByLabelText("问题 ID"), { target: { value: "valid" } });
    fireEvent.change(screen.getByLabelText("什么情况算“是”？"), { target: { value: "明确满足" } });
    fireEvent.click(screen.getByRole("button", { name: "保存问题" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      (buildDecisionPayload(useDecisionLab.getState().draft).questions as Record<string, { criteria: unknown }>).valid
        .criteria,
    ).toEqual({ true: "明确满足" });
  });
});
