import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { cloneElement, type ReactElement } from "react";
import LlmBenchmarkPage from "@/pages/LlmBenchmarkPage";
import {
  benchmarkReport,
  benchmarkDistribution,
  benchmarkRequestTrend,
  saveBenchmarkReport,
  benchmarkSampleRates,
  benchmarkSummary,
  percentile,
  validateBenchmarkConfig,
  type BenchmarkConfig,
  type BenchmarkRun,
  type BenchmarkSample,
} from "@/lib/llm-benchmark";

const api = vi.hoisted(() => ({ start: vi.fn(), cancel: vi.fn(), list: vi.fn() }));
const files = vi.hoisted(() => ({ save: vi.fn(), allow: vi.fn(), write: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: files.save }));
vi.mock("@/lib/tauri-commands", () => ({ syncFileSaveAllowlist: files.allow, writeTextToFile: files.write }));
vi.mock("@/lib/feedback", () => ({
  notifyOperationSuccess: files.success,
  notifyOperationError: files.error,
  formatError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
vi.mock("recharts", async (original) => ({
  ...(await original<object>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 280 }),
}));
vi.mock("@/lib/llm-benchmark", async (original) => ({
  ...(await original<object>()),
  startBenchmark: api.start,
  cancelBenchmark: api.cancel,
  listBenchmarks: api.list,
}));
const config: BenchmarkConfig = {
  endpoint: "http://localhost:11434/v1",
  model: "local-model",
  prompt: "用户提供的实际文本",
  concurrency: [1],
  requests: 10,
  warmup: 1,
  timeoutSeconds: 120,
  maxTokens: 256,
  temperature: null,
  includeUsage: true,
};
const sample = (changes: Partial<BenchmarkSample> = {}): BenchmarkSample => ({
  index: 0,
  concurrency: 1,
  warmup: false,
  status: "success",
  queueMs: 0,
  durationMs: 200,
  firstContentMs: 50,
  firstReasoningMs: null,
  lastContentMs: 180,
  chunkIntervalsMs: [],
  characters: 20,
  outputTokens: 10,
  error: null,
  ...changes,
});
const run = (samples: BenchmarkSample[] = []): BenchmarkRun => ({
  id: "run-1",
  createdAt: 1,
  config,
  state: "completed",
  inFlight: 0,
  samples,
  stages: [{ concurrency: 1, wallMs: 1000 }],
  error: null,
});
const clients: QueryClient[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([]);
  api.start.mockResolvedValue("run-1");
  api.cancel.mockResolvedValue(undefined);
  files.save.mockResolvedValue("C:/reports/benchmark.json");
  files.allow.mockResolvedValue(undefined);
  files.write.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});
function mount(initial = "/tools/llm-benchmark") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initial]}>
        <LlmBenchmarkPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it("excludes warmups and failed requests from latency and throughput without hiding their counts", () => {
  const [summary] = benchmarkSummary(
    run([
      sample(),
      sample({ warmup: true, durationMs: 9000, outputTokens: 10000 }),
      sample({ status: "failed", durationMs: 9000, outputTokens: 10000 }),
      sample({ status: "timeout" }),
      sample({ status: "cancelled" }),
    ]),
  );
  expect(summary).toMatchObject({
    attempted: 4,
    success: 1,
    failed: 1,
    timeout: 1,
    cancelled: 1,
    p50: 200,
    p95: 200,
    tokensPerSecond: 10,
    charactersPerSecond: 20,
    requestsPerSecond: 1,
    usageSamples: 1,
  });
});
it("does not estimate tokens for partial usage, unmeasured stages, or zero duration", () => {
  const [summary] = benchmarkSummary(run([sample(), sample({ outputTokens: null })]));
  expect(summary.tokensPerSecond).toBeNull();
  expect(summary.charactersPerSecond).toBe(40);
  expect(summary.usageSamples).toBe(1);
  const active = run([sample()]);
  active.stages = [];
  expect(benchmarkSummary(active)[0].tokensPerSecond).toBeNull();
  expect(benchmarkSampleRates(sample({ durationMs: 0 })).tokensPerSecond).toBeNull();
  expect(benchmarkSampleRates(sample({ status: "failed" })).charactersPerSecond).toBeNull();
  expect(benchmarkSampleRates(sample()).tokensPerSecond).toBe(50);
  expect(benchmarkSummary(run([sample({ status: "failed" })]))[0]).toMatchObject({
    measured: true,
    requestsPerSecond: 0,
    tokensPerSecond: null,
  });
  expect(benchmarkSummary(active)[0]).toMatchObject({ measured: false, requestsPerSecond: null });
});
it("uses nearest-rank percentiles and rejects invalid numeric samples", () => {
  expect(percentile([100, 200, 300, 400], 0.5)).toBe(200);
  expect(percentile([100, Number.NaN, -1], 0.95)).toBe(100);
  expect(percentile([], 0.95)).toBeNull();
});
it("exports only approved fields and makes CSV formula text inert", () => {
  const input = {
    ...run([sample({ error: '=HYPERLINK("https://example.com")' })]),
    apiKey: "top-secret",
    config: { ...config, apiKey: "config-secret" },
  };
  for (const format of ["json", "csv", "md"] as const) {
    const report = benchmarkReport(input, format);
    expect(report).not.toContain("top-secret");
    expect(report).not.toContain("config-secret");
    expect(report).not.toContain("apiKey");
  }
  expect(benchmarkReport(input, "csv")).toContain("'=HYPERLINK");
});
it("rejects invalid endpoints and load parameters before invoking the backend", () => {
  for (const steps of ["1,1", "0", "65", "1.5", "NaN", "1,2,3,4,5,6,7,8,9"])
    expect(() => validateBenchmarkConfig(config, steps, "")).toThrow();
  expect(() =>
    validateBenchmarkConfig({ ...config, endpoint: "https://user:secret@example.com/v1" }, "1", ""),
  ).toThrow();
  expect(() => validateBenchmarkConfig({ ...config, requests: 1.1 }, "1", "")).toThrow();
  expect(validateBenchmarkConfig(config, "1，2 4", "").concurrency).toEqual([1, 2, 4]);
});
it("accepts Ollama navigation parameters without sending any request until start", async () => {
  mount("/tools/llm-benchmark?endpoint=http%3A%2F%2Flocalhost%3A11434%2Fv1&model=chosen-model");
  expect(screen.getByLabelText("接口地址")).toHaveValue("http://localhost:11434/v1");
  expect(screen.getByLabelText("模型名")).toHaveValue("chosen-model");
  expect(api.start).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("测试文本"), { target: { value: "实际输入" } });
  fireEvent.change(screen.getByLabelText(/API Key/), { target: { value: "session-secret" } });
  let finish: (value: string) => void = () => {};
  api.start.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const start = screen.getByRole("button", { name: "开始测试" });
  fireEvent.click(start);
  fireEvent.click(start);
  await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
  expect(api.start).toHaveBeenCalledWith(
    expect.objectContaining({ model: "chosen-model", prompt: "实际输入", concurrency: [1] }),
    "session-secret",
  );
  finish("run-1");
  await waitFor(() => expect(screen.getByRole("tab", { name: "运行结果" })).toHaveAttribute("data-state", "active"));
});
it("surfaces invalid concurrency without starting a run", async () => {
  mount("/tools/llm-benchmark?endpoint=http%3A%2F%2Flocalhost%3A11434%2Fv1&model=chosen-model");
  fireEvent.change(screen.getByLabelText("测试文本"), { target: { value: "实际输入" } });
  fireEvent.change(screen.getByLabelText(/并发阶梯/), { target: { value: "1,1" } });
  fireEvent.click(screen.getByRole("button", { name: "开始测试" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("不能重复");
  expect(api.start).not.toHaveBeenCalled();
});
it("cancels the active run rather than the selected historical result", async () => {
  api.list.mockResolvedValue([
    { ...run(), id: "old-report" },
    { ...run(), id: "active-run", state: "running" },
  ]);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "停止测试" }));
  await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("active-run"));
  expect(screen.getByRole("button", { name: "开始测试" })).toBeDisabled();
});

it("exposes benchmark summary and request tables with stable semantics", async () => {
  const user = userEvent.setup();
  api.list.mockResolvedValue([run([sample()])]);
  mount();
  await user.click(await screen.findByRole("tab", { name: "运行结果" }));

  const summary = screen.getByRole("table", { name: "并发档位测试结果" });
  const summaryRegion = screen.getByRole("region", { name: "并发档位测试结果，可横向滚动" });
  expect(summaryRegion).toHaveAttribute("tabindex", "0");
  expect(summaryRegion).toHaveClass("focus-windows", "overflow-x-auto");
  expect(within(summaryRegion).getByRole("table", { name: "并发档位测试结果" })).toBe(summary);
  expect(within(summary).getAllByRole("columnheader")).toHaveLength(10);
  expect(
    within(summary)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(summary).getByRole("rowheader", { name: "1" })).toBeInTheDocument();

  await user.click(screen.getByText("逐请求记录（1）"));
  const requests = screen.getByRole("table", { name: "逐请求性能明细（最近 200 条）" });
  const requestRegion = screen.getByRole("region", { name: "逐请求性能明细，可横向和纵向滚动" });
  expect(requestRegion).toHaveAttribute("tabindex", "0");
  expect(requestRegion).toHaveClass("focus-windows", "overflow-auto", "max-h-96");
  expect(within(requestRegion).getByRole("table", { name: "逐请求性能明细（最近 200 条）" })).toBe(requests);
  expect(within(requests).getAllByRole("columnheader")).toHaveLength(10);
  expect(
    within(requests)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(requests).getByRole("rowheader", { name: "1/1" })).toBeInTheDocument();
  expect(requests).toHaveClass("min-w-[1000px]");
});

it("keeps the empty request table out of the tab order", async () => {
  api.list.mockResolvedValue([run()]);
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole("tab", { name: "运行结果" }));
  await user.click(screen.getByText("逐请求记录（0）"));
  expect(screen.getByRole("region", { name: "逐请求性能明细，可横向和纵向滚动" })).not.toHaveAttribute("tabindex");
});

it("builds distributions only from successful formal requests and bounds trends without zero-filling gaps", () => {
  const input = run([
    sample({ durationMs: 0 }),
    sample({ durationMs: 100 }),
    sample({ durationMs: 900, warmup: true }),
    sample({ durationMs: 800, status: "failed" }),
  ]);
  const bins = benchmarkDistribution(input);
  expect(bins).toHaveLength(10);
  expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(2);
  expect(bins[0].count).toBe(1);
  expect(bins[9].count).toBe(1);
  expect(benchmarkDistribution(run([sample({ warmup: true })]))).toEqual([]);
  const trend = benchmarkRequestTrend(
    run(Array.from({ length: 250 }, (_, index) => sample({ index, status: index === 249 ? "failed" : "success" }))),
  );
  expect(trend).toHaveLength(200);
  expect(trend[0].order).toBe(51);
  expect(trend.at(-1)).toMatchObject({ order: 250, successMs: null, failureMs: 200, firstContentMs: null });
});

it("saves through the native dialog and path authorization before writing the chosen file", async () => {
  const path = await saveBenchmarkReport(run([sample()]), "json");
  expect(path).toBe("C:/reports/benchmark.json");
  expect(files.save).toHaveBeenCalledWith(
    expect.objectContaining({ filters: [{ name: "JSON 报告", extensions: ["json"] }] }),
  );
  expect(files.allow).toHaveBeenCalledWith(path);
  expect(files.write).toHaveBeenCalledWith(expect.stringContaining('"summary"'), path);
  expect(files.allow.mock.invocationCallOrder[0]).toBeLessThan(files.write.mock.invocationCallOrder[0]);
});

it("does not write when the save dialog is cancelled or path authorization fails", async () => {
  files.save.mockResolvedValueOnce(null);
  expect(await saveBenchmarkReport(run(), "csv")).toBeNull();
  expect(files.allow).not.toHaveBeenCalled();
  expect(files.write).not.toHaveBeenCalled();
  files.allow.mockRejectedValueOnce(new Error("未授权路径"));
  await expect(saveBenchmarkReport(run(), "json")).rejects.toThrow("未授权路径");
  expect(files.write).not.toHaveBeenCalled();
});

it.each(["saved", "cancelled", "failed"] as const)("shows real export feedback for %s", async (outcome) => {
  const user = userEvent.setup();
  api.list.mockResolvedValue([run([sample()])]);
  if (outcome === "cancelled") files.save.mockResolvedValueOnce(null);
  if (outcome === "failed") files.write.mockRejectedValueOnce(new Error("磁盘写入失败"));
  mount();
  await waitFor(() => expect(api.list).toHaveBeenCalled());
  await user.click(screen.getByRole("tab", { name: "运行结果" }));
  await user.click(await screen.findByRole("button", { name: "导出 JSON" }));
  if (outcome === "saved") {
    expect(await screen.findByText("报告已保存：C:/reports/benchmark.json")).toBeInTheDocument();
    expect(files.success).toHaveBeenCalledWith("报告已保存", "C:/reports/benchmark.json");
  }
  if (outcome === "cancelled") {
    expect(await screen.findByText("已取消导出，未写入文件。")).toBeInTheDocument();
    expect(files.success).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
  }
  if (outcome === "failed") {
    expect(await screen.findByRole("alert")).toHaveTextContent("磁盘写入失败");
    expect(files.success).not.toHaveBeenCalled();
    expect(files.error).toHaveBeenCalled();
  }
  for (const title of [
    "完整请求延迟分位数",
    "首正文响应延迟",
    "输出 Token 吞吐",
    "正文字符吞吐",
    "成功请求速率",
    "请求结果组成",
    "成功请求耗时分布",
    "逐请求延迟趋势",
  ])
    expect(screen.getByRole("heading", { name: title })).toBeVisible();
});
