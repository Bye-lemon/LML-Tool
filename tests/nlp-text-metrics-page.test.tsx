import { formControl } from "./helpers/form-control";
import userEvent from "@testing-library/user-event";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import { computeTextMetrics, type TextMetricReport, type TextMetricRequest } from "@/lib/nlp-text-metrics";
import { setNlpText } from "@/lib/nlp-workspace";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/nlp-text-metrics-client", () => ({ runTextMetrics: mocks.run }));
vi.mock("@/components/nlp/EmbeddingComparison", () => ({ EmbeddingComparison: () => <div>Embedding comparison</div> }));
beforeEach(() => {
  setNlpText("CA");
  mocks.run.mockReset();
  mocks.run.mockImplementation(async (request: TextMetricRequest) => computeTextMetrics(request));
});
afterEach(cleanup);

it("computes true edit distances with explicit units and exposes the actual sequence", async () => {
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "ABC" } });
  await userEvent.click(screen.getByRole("tab", { name: "距离度量" }));
  fireEvent.click(screen.getByRole("button", { name: "计算距离" }));
  await screen.findByText("Damerau–Levenshtein");
  const inputRegion = screen.getByRole("region", { name: "输入表征统计，可横向滚动" });
  expect(inputRegion).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("table", { name: "输入表征统计" }).parentElement).toBe(inputRegion);
  expect(mocks.run.mock.calls[0][0]).toMatchObject({
    mode: "distance",
    before: "CA",
    after: "ABC",
    options: { unit: "codepoint", normalization: "none" },
  });
  expect(formControl(screen.getByLabelText("文本 A 指标序列"))).toHaveTextContent('["C","A"]');
  const card = screen.getByText("Damerau–Levenshtein").parentElement!;
  expect(within(card).getByText("2", { exact: true })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "导出指标 JSON" })).toBeEnabled();
});

it("uses ngram counts for lexical distribution and invalidates reports after parameters change", async () => {
  setNlpText("a a b");
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "a b b" } });
  await userEvent.click(screen.getByRole("tab", { name: "分布表征" }));
  fireEvent.change(formControl(screen.getByLabelText("指标序列单位")), { target: { value: "word" } });
  fireEvent.change(formControl(screen.getByLabelText("指标词切分方法")), { target: { value: "whitespace" } });
  fireEvent.change(formControl(screen.getByLabelText("分布 n-gram")), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "分析分布" }));
  await screen.findByText("差异特征 · 2-gram");
  expect(screen.getByText('["a","a"]')).toBeInTheDocument();
  const featureRegion = screen.getByRole("region", { name: "分布差异特征表，可键盘滚动" });
  expect(featureRegion).toHaveAttribute("tabindex", "0");
  expect(featureRegion).toHaveClass("focus-windows");
  const featureTable = within(featureRegion).getByRole("table", { name: "分布差异特征与统计值" });
  const featureHeaders = within(featureTable).getAllByRole("columnheader");
  expect(featureHeaders).toHaveLength(7);
  expect(featureHeaders.every((header) => header.getAttribute("scope") === "col")).toBe(true);
  featureRegion.focus();
  expect(featureRegion).toHaveFocus();
  expect(mocks.run.mock.calls[0][0].options).toMatchObject({ unit: "word", wordTokenizer: "whitespace", ngram: 2 });
  fireEvent.change(formControl(screen.getByLabelText("分布 n-gram")), { target: { value: "1" } });
  expect(screen.queryByText("差异特征 · 2-gram")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "导出指标 JSON" })).toBeDisabled();
});

it("aborts changed input and ignores a late worker report", async () => {
  const pending: { resolve: (report: TextMetricReport) => void; request: TextMetricRequest; signal: AbortSignal }[] =
    [];
  mocks.run.mockImplementation(
    (request: TextMetricRequest, signal: AbortSignal) =>
      new Promise<TextMetricReport>((resolve) => pending.push({ resolve, request, signal })),
  );
  render(<TextDiffPage />);
  await userEvent.click(screen.getByRole("tab", { name: "距离度量" }));
  fireEvent.click(screen.getByRole("button", { name: "计算距离" }));
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(formControl(screen.getByLabelText("文本 A")), { target: { value: "new" } });
  expect(pending[0].signal.aborted).toBe(true);
  await act(async () => pending[0].resolve(computeTextMetrics(pending[0].request)));
  expect(screen.queryByText("Damerau–Levenshtein")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "计算距离" }));
  expect(pending).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "取消计算" }));
  expect(pending[1].signal.aborted).toBe(true);
  expect(screen.getByText("计算已取消，后台 Worker 已终止。")).toBeInTheDocument();
});

it("surfaces capacity failures as callouts without a stale export", async () => {
  mocks.run.mockRejectedValue(new Error("距离计算超过容量"));
  render(<TextDiffPage />);
  await userEvent.click(screen.getByRole("tab", { name: "距离度量" }));
  fireEvent.click(screen.getByRole("button", { name: "计算距离" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("距离计算超过容量");
  expect(screen.getByRole("button", { name: "导出指标 JSON" })).toBeDisabled();
});
