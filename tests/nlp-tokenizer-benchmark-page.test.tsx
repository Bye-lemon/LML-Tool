import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TokenizerCorpusBenchmark } from "@/components/nlp/TokenizerCorpusBenchmark";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { setDatasetFiles } from "@/lib/nlp-dataset";
import type { BenchmarkReport, BenchmarkRequest, BenchmarkSummary } from "@/types/nlp";
const mocks = vi.hoisted(() => ({ start: vi.fn(), refresh: vi.fn(), report: null as BenchmarkReport | null }));
vi.mock("@/lib/tools-constants", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/nlp-tokenizer-benchmark", async () => {
  const actual = await vi.importActual<typeof import("@/lib/nlp-tokenizer-benchmark")>("@/lib/nlp-tokenizer-benchmark");
  return {
    ...actual,
    startTokenizerBenchmark: mocks.start,
    refreshTokenizerBenchmark: mocks.refresh,
    useTokenizerBenchmark: () => ({ progress: null, report: mocks.report, busy: false, error: "" }),
  };
});
const cached = ["a", "b", "c"].map((name) => ({ model: `org/${name}`, algorithm: "BPE", vocab_size: 10, bytes: 100 }));
function dataset(
  text = '{"text":"raw","body":"selected","id":"r1","domain":"code"}\n{"text":"raw 2","body":"selected 2","id":"r2","domain":"chat"}',
) {
  const data = parseTextCorpus("data.jsonl", text);
  data.name = "data.parquet";
  setDatasetFiles("/nlp", [{ data, field: "text", idField: "id", groupField: "" }]);
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.report = null;
  setDatasetFiles("/nlp", []);
});
afterEach(cleanup);
it("uses the shared dataset field and group selectors and snapshots selected rows", () => {
  dataset();
  render(<TokenizerCorpusBenchmark cached={cached} special />);
  fireEvent.change(formControl(screen.getByLabelText("分词评估数据集 1 文本字段")), { target: { value: "body" } });
  fireEvent.change(formControl(screen.getByLabelText("分词评估数据集 1 分组字段")), { target: { value: "domain" } });
  fireEvent.change(formControl(screen.getByLabelText("最多记录数")), { target: { value: "1" } });
  fireEvent.change(formControl(screen.getByLabelText("上下文预算 Tokens")), { target: { value: "512" } });
  fireEvent.click(screen.getByRole("button", { name: "开始评估" }));
  expect(mocks.start).toHaveBeenCalledWith(
    expect.objectContaining({
      models: ["org/a", "org/b"],
      special: true,
      context_budget: 512,
      samples: [
        expect.objectContaining({
          key: "0:1",
          source_field: "body",
          file: "data.parquet",
          line: 1,
          text: "selected",
          id: "r1",
          group: "code",
        }),
      ],
      dataset_manifest: expect.objectContaining({
        sampling: expect.objectContaining({ selected: 1, strategy: "first" }),
      }),
    }),
  );
});
it("excludes disappeared models and preserves shared dataset state after unmount", () => {
  dataset();
  const first = render(<TokenizerCorpusBenchmark cached={cached} special={false} />);
  fireEvent.change(formControl(screen.getByLabelText("最多记录数")), { target: { value: "2" } });
  fireEvent.click(formControl(screen.getByLabelText(/org\/c/)));
  first.unmount();
  render(<TokenizerCorpusBenchmark cached={cached.slice(0, 2)} special={false} />);
  expect(screen.getByText(/缓存模型列表已变化/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "开始评估" }));
  expect(mocks.start).toHaveBeenCalledWith(
    expect.objectContaining({
      models: ["org/a", "org/b"],
      samples: expect.arrayContaining([
        expect.objectContaining({ text: "raw" }),
        expect.objectContaining({ text: "raw 2" }),
      ]),
    }),
  );
});
it("marks reports stale after changing budget and exposes original and decoded sample", () => {
  dataset();
  const view = render(<TokenizerCorpusBenchmark cached={cached.slice(0, 2)} special={false} />);
  fireEvent.change(formControl(screen.getByLabelText("最多记录数")), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "开始评估" }));
  const request = mocks.start.mock.calls[0][0] as BenchmarkRequest;
  const summary: BenchmarkSummary = {
    success: 1,
    empty: 0,
    failed: 0,
    total_tokens: 2,
    content_tokens: 2,
    characters_per_token: 1.5,
    bytes_per_token: 1.5,
    mean: 2,
    p50: 2,
    p95: 2,
    p99: 2,
    max: 2,
    unknown_tokens: 1,
    unknown_ratio: 0.5,
    over_budget: 0,
    over_budget_ratio: 0,
    excess_tokens: 0,
    roundtrip_tested: 1,
    roundtrip_losses: 1,
    roundtrip_loss_ratio: 1,
    decode_failed: 0,
  };
  mocks.report = {
    version: 2,
    id: 1,
    cancelled: false,
    request,
    models: [
      {
        model: "org/a",
        revision: "commit",
        tokenizer_sha256: "sha",
        algorithm: "WordLevel",
        unknown_id: 0,
        observability_note: "实际指标",
        summary,
        rows: [
          {
            sample: 0,
            tokens: 2,
            content_tokens: 2,
            unknown: 1,
            characters: 3,
            bytes: 3,
            empty: false,
            error: null,
            over_budget: false,
            excess_tokens: 0,
            roundtrip_equal: false,
            decoded_preview: "[UNK]",
            decoded_bytes: 5,
            decoded_truncated: false,
            decode_error: null,
          },
        ],
        error: null,
        groups: [{ group: null, summary }],
        vocab_size: 3,
        observed_vocab_ids: 2,
        observed_vocab_ratio: 2 / 3,
        token_frequencies: [{ id: 0, token: "[UNK]", token_truncated: false, count: 1 }],
        frequencies_truncated: false,
        byte_fallback_ratio: null,
        subword_ratio: null,
      },
    ],
  };
  mocks.report.models.push({ ...mocks.report.models[0], model: "org/b" });
  view.rerender(<TokenizerCorpusBenchmark cached={cached.slice(0, 2)} special={false} />);
  for (const name of ["语料分词评估统计", "分词模型差异统计"]) {
    const region = screen.getByRole("region", { name: `${name}，可横向滚动` });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("table", { name }).parentElement).toBe(region);
  }
  fireEvent.click(screen.getByText("显式分组统计 · 1 组"));
  fireEvent.click(screen.getByText("Token 频率 · 前 1 个"));
  for (const name of ["分词显式分组统计", "分词 Token 频率"]) {
    const region = screen.getByRole("region", { name: `${name}，可键盘滚动` });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("table", { name }).parentElement).toBe(region);
  }
  expect(screen.queryByText(/先前任务快照/)).not.toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("上下文预算 Tokens")), { target: { value: "1024" } });
  expect(screen.getByText(/先前任务快照/)).toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("评估样本视图")), { target: { value: "roundtrip" } });
  fireEvent.click(screen.getByRole("button", { name: /#1 · data.parquet:1/ }));
  expect(screen.getByText("实际解码结果")).toBeInTheDocument();
  expect(screen.getAllByText("[UNK]").length).toBeGreaterThan(0);
  act(() => setDatasetFiles("/nlp", []));
  expect(screen.getByRole("button", { name: "保存 JSON 报告" })).toBeEnabled();
});
