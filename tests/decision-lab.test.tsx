import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DecisionQuestionEditor } from "@/components/DecisionQuestionEditor";
import DecisionLabPage from "@/pages/DecisionLabPage";
import { buildStateFields, newStateField, readStateFields } from "@/lib/decision-state";
import {
  buildDecisionPayload,
  initialDecisionDraft,
  inspectDecisionResponse,
  useDecisionLab,
  type DecisionDraft,
  type DecisionRun,
} from "@/lib/decision-lab";

const api = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: api }));
vi.mock("@/lib/model-toolchain-command", () => ({ requireModelToolchainDesktop: () => {} }));
const draft = (): DecisionDraft => ({
  ...initialDecisionDraft(),
  state: '{"text":"待评估内容"}',
  structuredState: true,
  stateFields: undefined,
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
    api.mockResolvedValue({
      status: 200,
      durationMs: 12,
      body: JSON.stringify({ ...body, diagnostic: "long response ".repeat(500) }),
    });
    render(<DecisionLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
    await waitFor(() => expect(screen.getAllByText("90.00%")).toHaveLength(2));
    expect(screen.getByText(/输入 Token：未返回/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("输出 JSON · 原始响应"));
    expect(screen.getByRole("region", { name: "输出 JSON 滚动区域" })).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByText("输入 JSON · 本次请求快照"));
    expect(screen.getByRole("region", { name: "输入 JSON 滚动区域" })).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByText("当前输入 JSON"));
    expect(screen.getByRole("region", { name: "当前输入 JSON 滚动区域" })).toHaveAttribute("tabindex", "0");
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
    useDecisionLab.getState().update({ state: "用户输入", stateFields: undefined });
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
  it("edits questions inline and adds or removes independent questions", () => {
    render(<DecisionLabPage />);
    const context = screen.getByRole("region", { name: "上下文 · state" });
    expect(
      within(screen.getByRole("region", { name: "问题列表" })).queryByRole("region", { name: "上下文 · state" }),
    ).not.toBeInTheDocument();
    fireEvent.change(within(context).getByLabelText("字段名 1"), { target: { value: "shared" } });
    fireEvent.change(within(context).getByLabelText("字段 1 值"), { target: { value: "共同上下文" } });
    expect(screen.getByLabelText("要判断什么是否成立？")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("要判断什么是否成立？"), { target: { value: "第一个问题" } });
    fireEvent.click(screen.getByRole("button", { name: "添加问题" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useDecisionLab.getState().draft.questions.map((q) => q.key)).toEqual(["question_1", "question_2"]);
    const second = within(screen.getByRole("region", { name: "问题 2" }));
    fireEvent.change(second.getByLabelText("要判断什么是否成立？"), { target: { value: "是否满足条件？" } });
    expect(useDecisionLab.getState().draft.questions[1].instructions).toBe("是否满足条件？");
    expect(useDecisionLab.getState().draft.questions[0].instructions).toBe("第一个问题");
    fireEvent.click(screen.getByRole("button", { name: "移除问题 1" }));
    expect(screen.getByLabelText("要判断什么是否成立？")).toHaveValue("是否满足条件？");
    expect(useDecisionLab.getState().draft.questions.map((q) => q.key)).toEqual(["question_2"]);
    expect(screen.getByLabelText("字段 1 值")).toHaveValue("共同上下文");
    fireEvent.click(screen.getByRole("button", { name: "移除问题 1" }));
    expect(useDecisionLab.getState().draft.questions).toHaveLength(0);
    expect(screen.getByLabelText("字段 1 值")).toHaveValue("共同上下文");
    fireEvent.click(screen.getByRole("button", { name: "添加问题" }));
    expect(screen.getAllByRole("region", { name: "上下文 · state" })).toHaveLength(1);
    expect(screen.getByLabelText("字段 1 值")).toHaveValue("共同上下文");
  });
  it("rejects duplicate inline question IDs before making a request", () => {
    useDecisionLab.setState({ draft: draft() });
    render(<DecisionLabPage />);
    const third = within(screen.getByRole("region", { name: "问题 3" }));
    fireEvent.change(third.getByLabelText("问题 ID"), { target: { value: "class" } });
    fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
    expect(screen.getByRole("alert")).toHaveTextContent("不能重复");
    expect(api).not.toHaveBeenCalled();
    fireEvent.change(third.getByLabelText("问题 ID"), { target: { value: "valid" } });
    fireEvent.change(third.getByLabelText("什么情况算“是”？"), { target: { value: "明确满足" } });
    expect(
      (buildDecisionPayload(useDecisionLab.getState().draft).questions as Record<string, { criteria: unknown }>).valid
        .criteria,
    ).toEqual({ true: "明确满足" });
  });
});

describe("decision context fields", () => {
  it("allows an empty draft to switch modes and round trips typed fields through JSON", async () => {
    const user = userEvent.setup();
    render(<DecisionLabPage />);
    await user.click(screen.getByRole("combobox", { name: "上下文输入方式" }));
    await user.click(screen.getByRole("option", { name: "JSON" }));
    expect(screen.getByLabelText("状态 · state")).toHaveValue("");
    const state = { title: "内容", count: 3, nested: { values: [true, null] } };
    fireEvent.change(screen.getByLabelText("状态 · state"), { target: { value: JSON.stringify(state) } });
    await user.click(screen.getByRole("combobox", { name: "上下文输入方式" }));
    await user.click(screen.getByRole("option", { name: "按字段填写" }));
    expect(screen.getByLabelText("字段名 2")).toHaveValue("count");
    expect(screen.getByLabelText("字段 2 值")).toHaveValue("3");
    expect(buildStateFields(useDecisionLab.getState().draft.stateFields!)).toEqual(state);
    await user.click(screen.getByRole("combobox", { name: "上下文输入方式" }));
    await user.click(screen.getByRole("option", { name: "JSON" }));
    expect(JSON.parse((screen.getByLabelText("状态 · state") as HTMLTextAreaElement).value)).toEqual(state);
  });
  it("keeps an incompatible JSON array intact when field conversion is requested", async () => {
    const user = userEvent.setup();
    useDecisionLab.setState({ draft: { ...draft(), state: '[{"value":1}]' } });
    render(<DecisionLabPage />);
    await user.click(screen.getByRole("combobox", { name: "上下文输入方式" }));
    await user.click(screen.getByRole("option", { name: "按字段填写" }));
    expect(screen.getByRole("alert")).toHaveTextContent("只有 JSON 对象");
    expect(screen.getByLabelText("状态 · state")).toHaveValue('[{"value":1}]');
    expect(useDecisionLab.getState().draft.stateFields).toBeUndefined();
  });
  it("preserves typed JSON, whitespace and special keys through field conversion", () => {
    const original =
      '{"subject":"  内容  ","__proto__":{"a":1},"constructor":null,"count":3,"ready":true,"items":["a",2]}';
    const fields = readStateFields(original);
    const state = buildStateFields(fields);
    expect(state).toEqual(JSON.parse(original));
    expect(Object.getPrototypeOf(state)).toBe(Object.prototype);
    expect(Object.hasOwn(state, "__proto__")).toBe(true);
    expect(() => readStateFields('["array"]')).toThrow("只有 JSON 对象");
    expect(() => readStateFields('"text"')).toThrow("只有 JSON 对象");
    expect(() => readStateFields("{broken")).toThrow("原内容已保留");
  });
  it("rejects unnamed, duplicate and malformed fields instead of overwriting data", () => {
    expect(() => buildStateFields([])).toThrow("至少一个");
    expect(() => buildStateFields([newStateField(" ", "value")])).toThrow("字段名必填");
    expect(() => buildStateFields([newStateField("x", "first"), newStateField(" x ", "second")])).toThrow("不能重复");
    expect(() => buildStateFields([newStateField("value", "{", "json")])).toThrow("不是有效的 JSON");
  });
  it("adds fields and sends a named state object, then restores the run snapshot", async () => {
    api.mockResolvedValue({
      status: 200,
      durationMs: 12,
      body: JSON.stringify({ answers: { question_1: { type: "noul", noul: 0.8 } } }),
    });
    render(<DecisionLabPage />);
    fireEvent.change(screen.getByLabelText("字段名 1"), { target: { value: "subject" } });
    fireEvent.change(screen.getByLabelText("字段 1 值"), { target: { value: "待判断的标题" } });
    fireEvent.click(screen.getByRole("button", { name: "添加上下文字段" }));
    fireEvent.change(screen.getByLabelText("字段名 2"), { target: { value: "body" } });
    fireEvent.change(screen.getByLabelText("字段 2 值"), { target: { value: "内容\n第二行" } });
    fireEvent.change(screen.getByLabelText("要判断什么是否成立？"), { target: { value: "是否满足条件？" } });
    fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
    await waitFor(() => expect(screen.getAllByText("80.00%")).toHaveLength(2));
    expect(api.mock.calls[0][1].payload.state).toEqual({ subject: "待判断的标题", body: "内容\n第二行" });
    expect(api.mock.calls[0][1].payload.state).not.toHaveProperty("stateFields");
    fireEvent.change(screen.getByLabelText("字段 1 值"), { target: { value: "新标题" } });
    expect(screen.getByRole("status")).toHaveTextContent("输入已修改");
    fireEvent.click(screen.getByRole("button", { name: "加载此记录到编辑区" }));
    expect(screen.getByLabelText("字段 1 值")).toHaveValue("待判断的标题");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "移除字段 1" }));
    expect(screen.getByLabelText("字段名 1")).toHaveValue("body");
    expect(screen.getByLabelText("字段 1 值")).toHaveValue("内容\n第二行");
  });
  it("blocks an invalid field request and disables field edits while running", async () => {
    render(<DecisionLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
    expect(screen.getByRole("alert")).toHaveTextContent("字段名必填");
    expect(api).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("字段名 1"), { target: { value: "text" } });
    fireEvent.change(screen.getByLabelText("要判断什么是否成立？"), { target: { value: "是否满足条件？" } });
    let finish!: (value: unknown) => void;
    api.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
    expect(screen.getByLabelText("字段名 1")).toBeDisabled();
    expect(screen.getByRole("button", { name: "添加上下文字段" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /请求中/ })).toBeDisabled();
    finish({
      status: 200,
      durationMs: 12,
      body: JSON.stringify({ answers: { question_1: { type: "noul", noul: 0.5 } } }),
    });
    await waitFor(() => expect(screen.getByLabelText("字段名 1")).not.toBeDisabled());
  });
});

describe("Jev 1.14 images and Box", () => {
  const image = { name: "photo.png", dataUrl: "data:image/png;base64,aGVsbG8=", reference: "image_12345678" };
  const visual = (): DecisionDraft => ({
    ...initialDecisionDraft(),
    images: [image],
    questions: [
      { key: "target", type: "box", instructions: "定位图片中的目标", structuredInstructions: false, criteria: "" },
    ],
  });
  it("pins the model and sends image-only state with assets and no Box criteria", () => {
    const payload = buildDecisionPayload(visual());
    expect(payload.model).toBe("jev-1.14.0");
    expect(payload.state).toEqual({ context: "", images: [image.reference] });
    expect(payload.assets).toEqual({ [image.reference]: { type: "image", format: "png", data_base64: "aGVsbG8=" } });
    expect(payload.questions).toEqual({ target: { type: "box", instructions: "定位图片中的目标" } });
  });
  it("rejects Box without images, old models, duplicate references and unsupported formats", () => {
    expect(() => buildDecisionPayload({ ...visual(), images: [] })).toThrow("需要至少一张");
    expect(() => buildDecisionPayload({ ...visual(), model: "jev-1.13.0" })).toThrow("1.14");
    expect(() => buildDecisionPayload({ ...visual(), protocol: "openai" })).toThrow("不支持 Box");
    expect(() => buildDecisionPayload({ ...visual(), images: [image, image] })).toThrow("引用重复");
    expect(() =>
      buildDecisionPayload({ ...visual(), images: [{ ...image, dataUrl: "data:image/webp;base64,aGVsbG8=" }] }),
    ).toThrow("仅支持");
  });
  it("validates fractional Box edges without expecting class probabilities", () => {
    const config = visual();
    const record: DecisionRun = {
      id: "box",
      createdAt: 0,
      draft: config,
      payload: buildDecisionPayload(config),
      response: {
        status: 200,
        durationMs: 1,
        body: JSON.stringify({
          answers: { target: { type: "box", confidence: 0.8, box: { left: 0.1, right: 0.5, top: 0.2, bottom: 0.9 } } },
        }),
      },
    };
    expect(inspectDecisionResponse(record).issues).toEqual([]);
    record.response!.body = JSON.stringify({
      answers: { target: { type: "box", confidence: 0.8, box: { left: 0.8, right: 0.5, top: 0.2, bottom: 0.9 } } },
    });
    expect(inspectDecisionResponse(record).issues).toEqual([expect.stringContaining("边界顺序")]);
  });
  it("hides criteria for Box and resets the preview image when history changes", async () => {
    const config = visual();
    config.images = [image, { ...image, name: "other.png", reference: "image_87654321" }];
    useDecisionLab.setState({ draft: config });
    const view = render(<FormHarness />);
    expect(screen.queryByText("高级 JSON")).not.toBeInTheDocument();
    view.unmount();
    const record: DecisionRun = {
      id: "box",
      createdAt: 0,
      draft: config,
      payload: buildDecisionPayload(config),
      response: {
        status: 200,
        durationMs: 1,
        body: JSON.stringify({
          answers: { target: { type: "box", confidence: 0.8, box: { left: 0.1, right: 0.5, top: 0.2, bottom: 0.9 } } },
        }),
      },
    };
    useDecisionLab.setState({ runs: [record], selected: record.id });
    render(<DecisionLabPage />);
    expect(screen.getByLabelText("模型返回的定位框")).toHaveStyle({
      left: "10%",
      top: "20%",
      width: "40%",
      height: "70%",
    });
    expect(screen.getByAltText("定位预览：photo.png")).toHaveAttribute("src", image.dataUrl);
    await userEvent.click(screen.getByRole("combobox", { name: "定位框预览图片" }));
    await userEvent.click(screen.getByRole("option", { name: "other.png" }));
    expect(screen.getByAltText("定位预览：other.png")).toBeInTheDocument();
    act(() => {
      useDecisionLab.setState({
        runs: [{ ...record, id: "single", draft: { ...config, images: [image] } }],
        selected: "single",
      });
    });
    expect(screen.getByAltText("定位预览：photo.png")).toBeInTheDocument();
  });
  it("forwards long-context opt in with the run snapshot", async () => {
    useDecisionLab.setState({ draft: { ...visual(), longContext: true } });
    api.mockResolvedValue({ status: 200, durationMs: 1, body: "{}" });
    await useDecisionLab.getState().run();
    expect(api).toHaveBeenCalledWith(
      "run_decision_experiment",
      expect.objectContaining({ longContext: true, payload: expect.objectContaining({ assets: expect.any(Object) }) }),
      undefined,
    );
  });
});
