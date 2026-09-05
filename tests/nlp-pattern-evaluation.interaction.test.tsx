import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RegexPage from "@/pages/nlp/RegexPage";
import { useWorkbenchMode } from "@/lib/nlp-workbench-mode";
import { setDatasetFiles } from "@/lib/nlp-dataset";
import { NlpResourceScope, getNlpResourceSnapshot } from "@/lib/nlp-resources";
import { evaluatePatternCase, type EvaluationReport, type EvaluationRequest } from "@/lib/nlp-pattern-evaluation";
import { runPatternEvaluation } from "@/lib/nlp-pattern-evaluation-client";

vi.mock("@/lib/nlp-pattern-evaluation-client", () => ({ runPatternEvaluation: vi.fn() }));
const reportFor = (request: EvaluationRequest): EvaluationReport => ({
  schema: "lml-pattern-evaluation",
  version: 1,
  engineVersion: 1,
  createdAt: "2026-09-05",
  elapsedMs: 2,
  request: {
    current: request.current,
    baseline: request.baseline,
    settings: request.settings,
    manifest: request.manifest,
  },
  rows: request.cases.map((sample) => ({
    sample,
    current: evaluatePatternCase(sample, request.current, request.settings),
    ...(request.baseline ? { baseline: evaluatePatternCase(sample, request.baseline, request.settings) } : {}),
  })),
});
beforeEach(() => {
  setDatasetFiles("/nlp/regex", []);
  const mode = renderHook(() => useWorkbenchMode("/nlp/regex"));
  act(() => mode.result.current[1]("sample"));
  mode.unmount();
  vi.mocked(runPatternEvaluation).mockReset();
  vi.mocked(runPatternEvaluation).mockImplementation(async (request) => reportFor(request));
});
afterEach(cleanup);
const mount = () =>
  render(
    <NlpResourceScope path="/nlp/regex">
      <RegexPage />
    </NlpResourceScope>,
  );
const openDataset = () => {
  fireEvent.click(screen.getByRole("button", { name: "数据集" }));
  fireEvent.click(screen.getByRole("button", { name: "载入跨度标注示例" }));
};

it("evaluates imported labels, locates a false positive and returns to the sample with the actual rule", async () => {
  mount();
  openDataset();
  fireEvent.click(screen.getByRole("button", { name: "运行标注评测（4 条）" }));
  await screen.findByRole("table", { name: "严格跨度评测统计" });
  const request = vi.mocked(runPatternEvaluation).mock.calls[0][0];
  expect(request.cases).toHaveLength(4);
  expect(request.manifest).toMatchObject({ sampling: { selected: 4 } });
  const resource = getNlpResourceSnapshot().resources.find((item) => item.source === "模式数据集标注评测")!;
  expect(JSON.parse(resource.getText()).summary.current).toMatchObject({
    tp: 4,
    fp: 1,
    fn: 0,
    successful: 4,
    failed: 0,
  });
  fireEvent.click(screen.getByRole("button", { name: /模型标注.jsonl · 行 3/ }));
  fireEvent.click(screen.getByRole("button", { name: /\[0, 4\).*Qwen/ }));
  const original = screen.getByLabelText("评测样本原文") as HTMLTextAreaElement;
  expect([original.selectionStart, original.selectionEnd]).toEqual([0, 4]);
  fireEvent.click(screen.getByRole("button", { name: "带入单样本检查" }));
  expect(screen.getByLabelText("输入文本")).toHaveValue("Qwen 和 Qwen3");
  expect(screen.getByLabelText("正则表达式（不含 / 分隔符）")).toHaveValue(request.current.source);
  expect(getNlpResourceSnapshot().resources.some((item) => item.source === "模式数据集标注评测")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "数据集" }));
  expect(screen.getByRole("table", { name: "严格跨度评测统计" })).toBeInTheDocument();
});

it("aborts changed settings and does not accept a late batch result", async () => {
  let complete!: (report: EvaluationReport) => void;
  vi.mocked(runPatternEvaluation).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  mount();
  openDataset();
  fireEvent.click(screen.getByRole("button", { name: "运行标注评测（4 条）" }));
  const [request, options] = vi.mocked(runPatternEvaluation).mock.calls[0];
  fireEvent.change(screen.getByLabelText("Current 规则"), { target: { value: "different" } });
  expect(options?.signal?.aborted).toBe(true);
  await act(async () => complete(reportFor(request)));
  expect(screen.queryByRole("table", { name: "严格跨度评测统计" })).not.toBeInTheDocument();
});

it("preserves a report as a historical resource when rules change, rather than relabeling old scores", async () => {
  mount();
  openDataset();
  fireEvent.click(screen.getByRole("button", { name: "运行标注评测（4 条）" }));
  await screen.findByRole("table", { name: "严格跨度评测统计" });
  fireEvent.change(screen.getByLabelText("Current 规则"), { target: { value: "changed" } });
  await waitFor(() => expect(screen.getByText(/历史评测快照 · 配置或数据已变化/)).toBeInTheDocument());
  const resource = getNlpResourceSnapshot().resources.find((item) => item.source === "模式数据集标注评测")!;
  expect(resource.description).toContain("历史");
  expect(JSON.parse(resource.getText()).request.current.source).not.toBe("changed");
});
