import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { buildDatasetManifest, selectDatasetRecords, type DatasetFile } from "@/lib/nlp-dataset";
import type { BenchmarkProgress, BenchmarkReport } from "@/types/nlp";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
let api: typeof import("@/lib/nlp-tokenizer-benchmark");
const request = {
  models: ["test/a", "test/b"],
  samples: [
    {
      source_field: "text",
      key: "0:2",
      id: "row-a",
      group: "en",
      file: "a.csv",
      line: 2,
      text: '=SUM(1,2)\n"quote"',
      error: null,
    },
  ],
  sources: [{ file: "a.csv", field: "text", total: 1, parsed: 1, limited: false }],
  special: false,
  context_budget: 3,
  decode_skip_special: true,
  dataset_manifest: null,
};
const summary = {
  success: 1,
  empty: 0,
  failed: 0,
  total_tokens: 2,
  content_tokens: 2,
  characters_per_token: 2,
  bytes_per_token: 2,
  mean: 2,
  p50: 2,
  p95: 2,
  p99: 2,
  max: 2,
  unknown_tokens: null,
  unknown_ratio: null,
  over_budget: 0,
  over_budget_ratio: 0,
  excess_tokens: 0,
  roundtrip_tested: 1,
  roundtrip_losses: 0,
  roundtrip_loss_ratio: 0,
  decode_failed: 0,
};
const report: BenchmarkReport = {
  version: 1,
  id: 9,
  cancelled: false,
  request,
  models: request.models.map((model, i) => ({
    model,
    revision: "commit",
    tokenizer_sha256: "sha",
    algorithm: "BPE",
    unknown_id: null,
    observability_note: "不可测",
    summary,
    rows: [
      {
        sample: 0,
        tokens: i ? 4 : 2,
        content_tokens: i ? 4 : 2,
        unknown: null,
        characters: 4,
        bytes: 4,
        empty: false,
        error: null,
        over_budget: i > 0,
        excess_tokens: i ? 1 : 0,
        roundtrip_equal: true,
        decoded_preview: null,
        decoded_bytes: 4,
        decoded_truncated: false,
        decode_error: null,
      },
    ],
    error: null,
    groups: [],
    vocab_size: 10,
    observed_vocab_ids: 2,
    observed_vocab_ratio: 0.2,
    token_frequencies: [],
    frequencies_truncated: false,
    byte_fallback_ratio: null,
    subword_ratio: null,
  })),
};
const progress = (phase: BenchmarkProgress["phase"]): BenchmarkProgress => ({
  id: 9,
  phase,
  completed: phase === "complete" ? 2 : 0,
  total: 2,
  current_model: "test/a",
  error: null,
});
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  mocks.invoke.mockReset();
  api = await import("@/lib/nlp-tokenizer-benchmark");
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("fixes row order and field selection before evaluating every model, including invalid and empty rows", () => {
  const first = parseTextCorpus("a.jsonl", '{"body":"one"}\n{"body":null}\nbad\n{"body":""}');
  const second = parseTextCorpus("b.csv", 'text,ignored\n"two\nlines",x\nthree,y');
  const files: DatasetFile[] = [
    { data: first, field: "body", idField: "", groupField: "" },
    { data: second, field: "text", idField: "", groupField: "" },
  ];
  const config = { strategy: "first" as const, limit: 5, seed: 42 };
  const records = selectDatasetRecords(files, config);
  const manifest = buildDatasetManifest(files, config, records);
  const result = api.createBenchmarkRequest(records, manifest, request.models, {
    special: true,
    contextBudget: 2048,
    decodeSkipSpecial: true,
  });
  expect(result.samples.map((s) => [s.file, s.line, s.text])).toEqual([
    ["a.jsonl", 1, "one"],
    ["a.jsonl", 2, null],
    ["a.jsonl", 3, null],
    ["a.jsonl", 4, ""],
    ["b.csv", 2, "two\nlines"],
  ]);
  expect(result.samples[2].error).toBe("无效 JSONL 记录");
  expect(result.special).toBe(true);
  expect(result.sources[1]).toMatchObject({ field: "text", parsed: 2, total: 2 });
  expect(() =>
    api.createBenchmarkRequest(records, manifest, ["test/a", "test/a"], {
      special: false,
      contextBudget: 1,
      decodeSkipSpecial: true,
    }),
  ).toThrow("不同");
});
it("retains sampled order, explicit IDs/groups and source fields even for duplicate filenames", () => {
  const files: DatasetFile[] = [
    {
      data: parseTextCorpus("same.jsonl", '{"body":"a","id":10,"group":"one"}\n{"body":"b","id":11,"group":"one"}'),
      field: "body",
      idField: "id",
      groupField: "group",
    },
    {
      data: parseTextCorpus("same.jsonl", '{"text":"c","id":12,"group":"two"}\n{"text":"d","id":13,"group":"two"}'),
      field: "text",
      idField: "id",
      groupField: "group",
    },
  ];
  const config = { strategy: "random" as const, limit: 4, seed: 42 };
  const records = selectDatasetRecords(files, config);
  const manifest = buildDatasetManifest(files, config, records);
  const options = { special: false, contextBudget: 3, decodeSkipSpecial: true };
  const result = api.createBenchmarkRequest(records, manifest, ["test/a"], options);
  expect(result.samples.map((row) => row.key)).toEqual(records.map((row) => row.key));
  for (const row of result.samples) {
    expect(row.source_field).toBe(row.key!.startsWith("0:") ? "body" : "text");
    expect(row.id).toBeTruthy();
    expect(row.group).toBeTruthy();
  }
  const exported = api.benchmarkToCsv({
    ...report,
    request: result,
    models: [
      { ...report.models[0], rows: result.samples.map((_, sample) => ({ ...report.models[0].rows[0], sample })) },
    ],
  });
  expect(parseTextCorpus("metrics.csv", exported).rows.map((row) => row.values.source_field)).toEqual(
    result.samples.map((row) => row.source_field),
  );
  const snapshotReport = { ...report, request: result };
  expect(api.isBenchmarkStale(snapshotReport, manifest, ["test/a"], options)).toBe(false);
  expect(api.isBenchmarkStale(snapshotReport, manifest, ["test/a"], { ...options, contextBudget: 4 })).toBe(true);
  manifest.selection.reverse();
  expect(result.dataset_manifest?.selection).not.toEqual(manifest.selection);
});
it("compares common successful rows only and keeps zero-token ratios undefined", () => {
  expect(api.compareBenchmarkModels(report)[0]).toMatchObject({
    common: 1,
    leftTokens: 2,
    rightTokens: 4,
    ratio: 2,
    meanDelta: 2,
    longer: 1,
    leftOver: 0,
    rightOver: 1,
  });
  const failed = structuredClone(report);
  failed.models[1].rows[0].tokens = null;
  expect(api.compareBenchmarkModels(failed)[0]).toMatchObject({ common: 0, ratio: null, meanDelta: null });
  const zero = structuredClone(report);
  zero.models[0].rows[0].tokens = 0;
  expect(api.compareBenchmarkModels(zero)[0].ratio).toBeNull();
});
it("rejects invalid budgets and too many explicit groups before IPC", () => {
  const files: DatasetFile[] = [{ data: parseTextCorpus("x.txt", "text"), field: "text", idField: "", groupField: "" }];
  const config = { strategy: "first" as const, limit: 1, seed: 1 };
  const records = selectDatasetRecords(files, config),
    manifest = buildDatasetManifest(files, config, records);
  const options = { special: false, contextBudget: 0, decodeSkipSpecial: true };
  expect(() => api.createBenchmarkRequest(records, manifest, ["test/a"], options)).toThrow("预算");
  const many = Array.from({ length: 101 }, (_, i) => ({ ...records[0], key: String(i), group: String(i) }));
  expect(() => api.createBenchmarkRequest(many, manifest, ["test/a"], { ...options, contextBudget: 1 })).toThrow(
    "100 个",
  );
});
it("exports quoted CSV rows with reproducible parameters and computes inflation only with two valid models", () => {
  const csv = api.benchmarkToCsv(report);
  expect(csv).toContain('"tokenizer_sha256"');
  expect(csv).toContain('"commit"');
  expect(csv).toContain('"\'=SUM(1,2)\n""quote"""');
  expect(api.rowInflation(report, 0, 4)).toBe(2);
  expect(api.rowInflation({ ...report, models: report.models.slice(0, 1) }, 0, 2)).toBeNull();
});
it("keeps polling after the page unmounts and fetches completed results once", async () => {
  let phase: BenchmarkProgress["phase"] = "running";
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "nlp_benchmark_start" ? 9 : command === "nlp_benchmark_status" ? progress(phase) : report,
  );
  const first = renderHook(() => api.useTokenizerBenchmark());
  await act(async () => {
    await api.startTokenizerBenchmark(request);
  });
  expect(first.result.current.busy).toBe(true);
  first.unmount();
  phase = "complete";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  const second = renderHook(() => api.useTokenizerBenchmark());
  expect(second.result.current.busy).toBe(false);
  expect(second.result.current.report?.id).toBe(9);
  await act(async () => {
    await api.refreshTokenizerBenchmark();
  });
  expect(mocks.invoke.mock.calls.filter(([command]) => command === "nlp_benchmark_result")).toHaveLength(1);
});
it("cancels the matching background job and retains a partial report", async () => {
  let phase: BenchmarkProgress["phase"] = "running";
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "nlp_benchmark_start") return 9;
    if (command === "nlp_benchmark_cancel") {
      phase = "cancelled";
      return;
    }
    if (command === "nlp_benchmark_status") return progress(phase);
    return { ...report, cancelled: true, models: report.models.slice(0, 1) };
  });
  const hook = renderHook(() => api.useTokenizerBenchmark());
  await act(async () => {
    await api.startTokenizerBenchmark(request);
    await api.cancelTokenizerBenchmark();
  });
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_benchmark_cancel", { id: 9 }, undefined);
  expect(hook.result.current.report?.cancelled).toBe(true);
  expect(hook.result.current.busy).toBe(false);
});
it("does not keep the UI busy when startup validation or IPC fails", async () => {
  mocks.invoke.mockRejectedValueOnce(new Error("缓存已迁移，请重新加载"));
  const hook = renderHook(() => api.useTokenizerBenchmark());
  await act(async () => {
    await api.startTokenizerBenchmark(request);
  });
  expect(hook.result.current.busy).toBe(false);
  expect(hook.result.current.error).toContain("缓存已迁移");
});
