import { beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DecisionLabPage from "@/pages/DecisionLabPage";
import {
  buildDecisionPayload,
  initialDecisionDraft,
  inspectDecisionResponse,
  useDecisionLab,
  useOpenAIDecisionLab,
  type DecisionDraft,
  type DecisionRun,
} from "@/lib/decision-lab";

const api = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: api }));
vi.mock("@/lib/model-toolchain-command", () => ({ requireModelToolchainDesktop: () => {} }));
const draft = (): DecisionDraft => ({
  ...initialDecisionDraft("openai"),
  stateFields: undefined,
  state: '{"text":"用户输入"}',
  structuredState: true,
  questions: [
    {
      key: "route",
      type: "choice",
      instructions: "分配到哪个部门？",
      structuredInstructions: false,
      criteria: '{"billing":"账单","support":null}',
    },
    {
      key: "severity",
      type: "score",
      instructions: "严重程度？",
      structuredInstructions: false,
      criteria: '["低","高"]',
    },
    {
      key: "urgent",
      type: "noul",
      instructions: "需要立即处理吗？",
      structuredInstructions: false,
      criteria: '{"true":"影响全部用户"}',
    },
  ],
});
function run(answers: unknown[]): DecisionRun {
  const config = draft();
  return {
    id: "openai",
    createdAt: 0,
    draft: config,
    payload: buildDecisionPayload(config),
    response: { status: 200, durationMs: 5, body: JSON.stringify({ model: "gpt-6-luna", answers }) },
  };
}
const answers = () => [
  {
    type: "choice",
    name: "route",
    choice: "billing",
    confidence: 0.8,
    probabilities: [
      { value: "billing", probability: 0.9 },
      { value: "support", probability: 0.1 },
    ],
  },
  {
    type: "score",
    name: "severity",
    score: 0.2,
    confidence: 0.6,
    probabilities: [
      { value: 0, label: "低", probability: 0.8 },
      { value: 1, label: "高", probability: 0.2 },
    ],
  },
  { type: "predicate", name: "urgent", probability: 0.75 },
];
beforeEach(() => {
  cleanup();
  api.mockReset();
  for (const [store, protocol] of [
    [useDecisionLab, "systemone"],
    [useOpenAIDecisionLab, "openai"],
  ] as const)
    store.setState({
      draft: initialDecisionDraft(protocol),
      apiKey: "",
      runs: [],
      selected: null,
      busy: false,
      error: null,
    });
});
it("encodes native OpenAI questions and serializes structured evidence explicitly", () => {
  const payload = buildDecisionPayload(draft());
  expect(payload).toEqual({
    model: "gpt-6-luna",
    input: '{"text":"用户输入"}',
    questions: [
      {
        name: "route",
        type: "choice",
        instructions: "分配到哪个部门？",
        choices: [{ value: "billing", description: "账单" }, { value: "support" }],
      },
      { name: "severity", type: "score", instructions: "严重程度？", levels: [{ label: "低" }, { label: "高" }] },
      { name: "urgent", type: "predicate", instructions: '需要立即处理吗？\n判定标准：{"true":"影响全部用户"}' },
    ],
  });
  const config = draft();
  config.questions[0].criteria = '{"only":null}';
  expect(() => buildDecisionPayload(config)).toThrow("至少需要 2");
});
it("encodes image-only input as inline user message and rejects URLs and oversize payloads", () => {
  const config = {
    ...draft(),
    state: "",
    structuredState: false,
    images: [{ name: "photo.png", dataUrl: "data:image/png;base64,YQ==" }],
  };
  expect(buildDecisionPayload(config).input).toEqual([
    {
      role: "user",
      content: [
        { type: "input_text", text: "" },
        { type: "input_image", image_url: "data:image/png;base64,YQ==" },
      ],
    },
  ]);
  expect(() =>
    buildDecisionPayload({ ...config, images: [{ name: "x", dataUrl: "https://example.com/x.png" }] }),
  ).toThrow("内联数据");
  expect(() =>
    buildDecisionPayload({
      ...config,
      images: [{ name: "x", dataUrl: `data:image/png;base64,${"a".repeat(2 * 1024 * 1024)}` }],
    }),
  ).toThrow("2 MiB");
});
it("normalizes probabilities for charts and preserves per-question refusals", () => {
  const result = inspectDecisionResponse(run(answers()));
  expect(result.issues).toEqual([]);
  expect(result.data?.answers).toMatchObject({
    urgent: { noul: 0.75 },
    severity: { legend: { "0": "低", "1": "高" } },
  });
  const refused = answers();
  refused[1] = { type: "refusal", name: "severity" } as never;
  expect(inspectDecisionResponse(run(refused)).issues).toEqual(["severity：模型拒绝回答。"]);
  expect(inspectDecisionResponse(run(answers().slice(0, 2))).issues).toContain("urgent：缺少答案。");
  const wrongName = answers();
  wrongName[0].name = "wrong";
  expect(inspectDecisionResponse(run(wrongName)).issues.join()).toContain("名称与请求不一致");
});
it("keeps tabs, keys, immutable snapshots and in-flight requests independent", async () => {
  const user = userEvent.setup();
  useDecisionLab.setState({ apiKey: "jev-secret" });
  useOpenAIDecisionLab.setState({ draft: draft(), apiKey: "openai-secret" });
  let finish!: (result: unknown) => void;
  api.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<DecisionLabPage />);
  await user.click(screen.getByRole("tab", { name: "Decision API" }));
  expect(screen.getAllByText("Predicate")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "运行实验" }));
  expect(api).toHaveBeenCalledWith(
    "run_decision_experiment",
    expect.objectContaining({
      endpoint: "https://api.openai.com/v1/decisions",
      apiKey: "openai-secret",
      payload: buildDecisionPayload(draft()),
    }),
    undefined,
  );
  await user.click(screen.getByRole("tab", { name: "SystemOne API" }));
  expect(screen.getByText("Noul")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "运行实验" })).toBeEnabled();
  finish(run(answers()).response);
  await waitFor(() => expect(useOpenAIDecisionLab.getState().runs).toHaveLength(1));
  expect(useDecisionLab.getState().runs).toHaveLength(0);
  expect(useDecisionLab.getState().apiKey).toBe("jev-secret");
  expect(JSON.stringify(useOpenAIDecisionLab.getState().runs)).not.toContain("openai-secret");
  await user.click(screen.getByRole("tab", { name: "Decision API" }));
  expect(screen.getByText("75.00%", { selector: "p" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("要判断什么是否成立？", { selector: "textarea" }), {
    target: { value: "新问题" },
  });
  expect(useOpenAIDecisionLab.getState().runs[0].draft.questions[2].instructions).toBe("需要立即处理吗？");
});
