import { formControl } from "./helpers/form-control";
import userEvent from "@testing-library/user-event";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyPatch } from "diff";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import { NlpResourceScope, getNlpResourceSnapshot } from "@/lib/nlp-resources";
import { setNlpText } from "@/lib/nlp-workspace";
import { computeTextMetrics, type TextMetricRequest } from "@/lib/nlp-text-metrics";
import type { TokenResult } from "@/types/nlp";

const mocks = vi.hoisted(() => ({ run: vi.fn(), list: vi.fn(), encode: vi.fn() }));
vi.mock("@/lib/nlp-text-metrics-client", () => ({ runTextMetrics: mocks.run }));
vi.mock("@/lib/tauri-commands", () => ({ listTokenizers: mocks.list, encodeTokens: mocks.encode }));
vi.mock("@/components/nlp/EmbeddingComparison", () => ({ EmbeddingComparison: () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  setNlpText("  HELLO \n👋");
  mocks.run.mockImplementation(async (request: TextMetricRequest) => computeTextMetrics(request));
  mocks.list.mockResolvedValue([{ model: "test/model", algorithm: "BPE", bytes: 1, vocab_size: 10 }]);
});
afterEach(cleanup);

function mount() {
  return render(
    <NlpResourceScope path="/nlp/diff">
      <TextDiffPage />
    </NlpResourceScope>,
  );
}
const resource = (source: string) => getNlpResourceSnapshot().resources.find((item) => item.source === source);
const encoded = (id: number, text: string): TokenResult => ({
  tokens: [{ id, token: text, special: false, start: 0, end: text.length }],
  decoded: text,
});

it("registers exact A/B alignment JSON and an applicable raw patch independent of display normalization", () => {
  const page = mount();
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "hello👋" } });
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "character" } });
  fireEvent.click(formControl(screen.getByLabelText("忽略空白")));
  fireEvent.click(formControl(screen.getByLabelText("忽略大小写")));
  const alignment = resource("对齐差异结果")!;
  expect(alignment).toMatchObject({ kind: "json", filename: "text-alignment.json" });
  const json = JSON.parse(alignment.getText());
  expect(json.input).toEqual({ before: "  HELLO \n👋", after: "hello👋" });
  expect(json.parameters).toMatchObject({ granularity: "character", ignoreWhitespace: true, ignoreCase: true });
  expect(json.counts.insert).toBe(0);
  expect(json.counts.delete).toBe(0);
  expect(json.parts[0].beforeText).toBe("  HELLO \n👋");
  const patch = resource("原文 Unified Patch")!;
  expect(patch.filename).toBe("text-comparison.patch");
  expect(applyPatch(json.input.before, patch.getText())).toBe(json.input.after);
  page.unmount();
  expect(getNlpResourceSnapshot().resources).toEqual([]);
});

it("keeps the actual metric report as a marked historical snapshot when drafts or parameters change", async () => {
  setNlpText("CA");
  mount();
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "ABC" } });
  await userEvent.click(screen.getByRole("tab", { name: "距离度量" }));
  expect(resource("距离度量实验结果")).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "计算距离" }));
  await waitFor(() => expect(resource("距离度量实验结果")).toBeDefined());
  const current = JSON.parse(resource("距离度量实验结果")!.getText());
  expect(current.distances.damerauLevenshtein).toBe(2);
  expect(current.input.before.units).toEqual(["C", "A"]);
  expect(current.snapshot.status).toBe("current");
  expect(Number.isFinite(Date.parse(current.snapshot.computedAt))).toBe(true);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "new draft" } });
  fireEvent.change(formControl(screen.getByLabelText("指标 Unicode 规范化")), { target: { value: "NFKC" } });
  const historical = resource("距离度量实验结果")!;
  expect(historical.description).toContain("历史实验快照");
  const json = JSON.parse(historical.getText());
  expect(json.input.after.source).toBe("ABC");
  expect(json.parameters.normalization).toBe("none");
  expect(json.snapshot).toEqual({ ...current.snapshot, status: "historical" });
  expect(screen.getByRole("button", { name: "导出指标 JSON" })).toBeDisabled();
  expect(resource("对齐差异结果")).toBeUndefined();
});

it("exposes Token alignment only after the matching input has finished encoding", async () => {
  const pending: ((value: TokenResult) => void)[] = [];
  mocks.encode.mockImplementation(() => new Promise<TokenResult>((resolve) => pending.push(resolve)));
  mount();
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "right" } });
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "token" } });
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(resource("对齐差异结果")).toBeUndefined();
  await act(async () => {
    pending[0](encoded(1, "left"));
    pending[1](encoded(2, "right"));
  });
  const json = JSON.parse(resource("对齐差异结果")!.getText());
  expect(json.parameters.tokenizer).toEqual({ model: "test/model", addSpecialTokens: false });
  expect(json.parts.map((part: { tokenIds: number[] }) => part.tokenIds)).toEqual([[1], [2]]);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "another draft" } });
  expect(resource("对齐差异结果")).toBeUndefined();
});
