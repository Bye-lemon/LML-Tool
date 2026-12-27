import { requireModelToolchainDesktop } from "@/lib/model-toolchain-command";
import { save } from "@tauri-apps/plugin-dialog";
import { syncFileSaveAllowlist, writeTextToFile } from "@/lib/tauri-commands";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export interface BenchmarkConfig {
  endpoint: string;
  model: string;
  prompt: string;
  concurrency: number[];
  requests: number;
  warmup: number;
  timeoutSeconds: number;
  maxTokens: number;
  temperature: number | null;
  includeUsage: boolean;
}
export interface BenchmarkSample {
  index: number;
  concurrency: number;
  warmup: boolean;
  status: string;
  queueMs: number;
  durationMs: number;
  firstContentMs: number | null;
  firstReasoningMs: number | null;
  lastContentMs: number | null;
  chunkIntervalsMs: number[];
  characters: number;
  outputTokens: number | null;
  error: string | null;
}
export interface BenchmarkRun {
  id: string;
  createdAt: number;
  config: BenchmarkConfig;
  state: string;
  inFlight: number;
  samples: BenchmarkSample[];
  stages: { concurrency: number; wallMs: number }[];
  error: string | null;
}
export const startBenchmark = (config: BenchmarkConfig, apiKey: string): Promise<string> => (
  requireModelToolchainDesktop(),
  wrapSpecta(spectaCommands.startLlmBenchmark(config, apiKey))
);
export const cancelBenchmark = (id: string) => (
  requireModelToolchainDesktop(),
  wrapSpectaVoid(spectaCommands.cancelLlmBenchmark(id))
);
export const listBenchmarks = (): Promise<BenchmarkRun[]> => (
  requireModelToolchainDesktop(),
  wrapSpecta(spectaCommands.listLlmBenchmarks()) as Promise<BenchmarkRun[]>
);
export function validateBenchmarkConfig(config: BenchmarkConfig, steps: string, apiKey: string): BenchmarkConfig {
  let endpoint: URL;
  try {
    endpoint = new URL(config.endpoint.trim());
  } catch {
    throw new Error("请输入有效的 HTTP(S) 接口地址。");
  }
  if (
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.href.length > 4096
  )
    throw new Error("接口地址必须为 HTTP(S)，不得包含凭据、查询参数或片段。");
  const concurrency = steps
    .split(/[,，\s]+/)
    .filter(Boolean)
    .map(Number);
  if (
    !concurrency.length ||
    concurrency.length > 8 ||
    concurrency.some((n) => !Number.isInteger(n) || n < 1 || n > 64) ||
    new Set(concurrency).size !== concurrency.length
  )
    throw new Error("并发阶梯须为 1–64 的整数，最多 8 档，且不能重复。");
  for (const [label, value, min, max] of [
    ["每档请求数", config.requests, 1, 1000],
    ["预热请求数", config.warmup, 0, 20],
    ["请求超时", config.timeoutSeconds, 1, 600],
    ["输出上限", config.maxTokens, 1, 131072],
  ] as const) {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label}须为 ${min}–${max} 的整数。`);
  }
  if (
    config.temperature !== null &&
    (!Number.isFinite(config.temperature) || config.temperature < 0 || config.temperature > 2)
  )
    throw new Error("Temperature 须为 0–2，或留空。");
  const utf8 = new TextEncoder();
  if (
    !config.model.trim() ||
    utf8.encode(config.model).length > 512 ||
    !config.prompt.trim() ||
    utf8.encode(config.prompt).length > 1_000_000
  )
    throw new Error("模型不能为空且不超过 512 字节；测试文本不能为空且不超过 1 MB。");
  if (apiKey.length > 8192 || /[\r\n]/.test(apiKey)) throw new Error("API Key 过长或包含换行。");
  return { ...config, endpoint: config.endpoint.trim(), model: config.model.trim(), concurrency };
}
export function benchmarkSampleRates(sample: BenchmarkSample) {
  const seconds =
    sample.status === "success" && Number.isFinite(sample.durationMs) && sample.durationMs > 0
      ? sample.durationMs / 1000
      : null;
  return {
    tokensPerSecond:
      seconds && sample.outputTokens !== null && Number.isFinite(sample.outputTokens) && sample.outputTokens >= 0
        ? sample.outputTokens / seconds
        : null,
    charactersPerSecond: seconds ? sample.characters / seconds : null,
  };
}
export function percentile(values: number[], fraction: number): number | null {
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  if (!sorted.length || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
}
export function benchmarkSummary(run: BenchmarkRun) {
  return run.config.concurrency.map((concurrency) => {
    const samples = run.samples.filter((s) => !s.warmup && s.concurrency === concurrency);
    const success = samples.filter((s) => s.status === "success");
    const measuredWall = run.stages.find((s) => s.concurrency === concurrency)?.wallMs;
    const wall = measuredWall !== undefined && Number.isFinite(measuredWall) && measuredWall > 0 ? measuredWall : null;
    const usageSamples = success.filter(
      (s) => s.outputTokens !== null && Number.isFinite(s.outputTokens) && s.outputTokens >= 0,
    ).length;
    const tokensKnown = success.length > 0 && usageSamples === success.length;
    return {
      concurrency,
      attempted: samples.length,
      success: success.length,
      failed: samples.filter((s) => s.status === "failed").length,
      timeout: samples.filter((s) => s.status === "timeout").length,
      cancelled: samples.filter((s) => s.status === "cancelled").length,
      usageSamples,
      measured: wall !== null,
      requestsPerSecond: wall ? success.length / (wall / 1000) : null,
      firstSamples: success.filter((s) => s.firstContentMs !== null).length,
      firstP50: percentile(
        success.flatMap((s) => (s.firstContentMs === null ? [] : [s.firstContentMs])),
        0.5,
      ),
      p50: percentile(
        success.map((s) => s.durationMs),
        0.5,
      ),
      firstP90: percentile(
        success.flatMap((s) => (s.firstContentMs === null ? [] : [s.firstContentMs])),
        0.9,
      ),
      firstP95: percentile(
        success.flatMap((s) => (s.firstContentMs === null ? [] : [s.firstContentMs])),
        0.95,
      ),
      p90: percentile(
        success.map((s) => s.durationMs),
        0.9,
      ),
      p95: percentile(
        success.map((s) => s.durationMs),
        0.95,
      ),
      tokensPerSecond:
        wall && tokensKnown ? success.reduce((sum, s) => sum + (s.outputTokens ?? 0), 0) / (wall / 1000) : null,
      charactersPerSecond:
        wall && success.length ? success.reduce((sum, s) => sum + s.characters, 0) / (wall / 1000) : null,
    };
  });
}
export function benchmarkDistribution(run: BenchmarkRun) {
  const values = run.samples
    .filter((s) => !s.warmup && s.status === "success" && Number.isFinite(s.durationMs) && s.durationMs >= 0)
    .map((s) => s.durationMs);
  if (!values.length) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return [{ range: `${min.toFixed(1)}`, count: values.length }];
  const width = (max - min) / 10;
  const decimals = Math.min(9, Math.max(1, Math.ceil(-Math.log10(width)) + 1));
  const bins = Array.from({ length: 10 }, (_, index) => ({
    range: `${(min + width * index).toFixed(decimals)}–${(min + width * (index + 1)).toFixed(decimals)}`,
    count: 0,
  }));
  for (const value of values) bins[Math.min(9, Math.floor((value - min) / width))]!.count++;
  return bins;
}
export function benchmarkRequestTrend(run: BenchmarkRun, limit = 200) {
  const samples = run.samples.filter((s) => !s.warmup);
  const count = Number.isFinite(limit) ? Math.max(1, Math.min(200, Math.floor(limit))) : 200;
  return samples.slice(-count).map((sample, index) => ({
    order: Math.max(0, samples.length - count) + index + 1,
    concurrency: sample.concurrency,
    successMs: sample.status === "success" ? sample.durationMs : null,
    failureMs: sample.status !== "success" ? sample.durationMs : null,
    firstContentMs: sample.status === "success" ? sample.firstContentMs : null,
  }));
}
export async function saveBenchmarkReport(run: BenchmarkRun, format: "json" | "csv" | "md"): Promise<string | null> {
  const path = await save({
    title: "保存接口压测报告",
    defaultPath: `benchmark-${run.id}.${format}`,
    filters: [{ name: `${format.toUpperCase()} 报告`, extensions: [format] }],
  });
  if (!path) return null;
  await syncFileSaveAllowlist(path);
  await writeTextToFile(benchmarkReport(run, format), path);
  return path;
}
export function benchmarkReport(run: BenchmarkRun, format: "json" | "csv" | "md"): string {
  // Explicit fields prevent future IPC additions (especially credentials) entering exports.
  if (format === "json") {
    const c = run.config;
    return JSON.stringify(
      {
        id: run.id,
        createdAt: run.createdAt,
        state: run.state,
        inFlight: run.inFlight,
        error: run.error,
        config: {
          endpoint: c.endpoint,
          model: c.model,
          prompt: c.prompt,
          concurrency: c.concurrency,
          requests: c.requests,
          warmup: c.warmup,
          timeoutSeconds: c.timeoutSeconds,
          maxTokens: c.maxTokens,
          temperature: c.temperature,
          includeUsage: c.includeUsage,
        },
        samples: run.samples.map((s) => ({
          index: s.index,
          concurrency: s.concurrency,
          warmup: s.warmup,
          status: s.status,
          queueMs: s.queueMs,
          durationMs: s.durationMs,
          firstContentMs: s.firstContentMs,
          firstReasoningMs: s.firstReasoningMs,
          lastContentMs: s.lastContentMs,
          chunkIntervalsMs: s.chunkIntervalsMs,
          characters: s.characters,
          outputTokens: s.outputTokens,
          error: s.error,
        })),
        stages: run.stages.map((s) => ({ concurrency: s.concurrency, wallMs: s.wallMs })),
        summary: benchmarkSummary(run),
      },
      null,
      2,
    );
  }
  if (format === "csv") {
    const fields = [
      "index",
      "concurrency",
      "warmup",
      "status",
      "queueMs",
      "durationMs",
      "firstContentMs",
      "firstReasoningMs",
      "lastContentMs",
      "characters",
      "outputTokens",
      "tokensPerSecond",
      "charactersPerSecond",
      "error",
    ] as const;
    const quote = (v: unknown) => {
      const text = String(v ?? "");
      return `"${(/^[\s]*[=+@-]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    };
    return [
      fields.join(","),
      ...run.samples.map((s) => {
        const row = { ...s, ...benchmarkSampleRates(s) };
        return fields.map((f) => quote(row[f])).join(",");
      }),
    ].join("\r\n");
  }
  return [
    `# 接口压测报告`,
    ``,
    `模型：${run.config.model.replace(/[\r\n]/g, " ")}；状态：${run.state}`,
    ``,
    `预热不纳入统计；延迟仅包含正式成功样本，采用最近秩分位数。Token 仅来自服务 usage，缺失时不估算。未完成档位或无有效墙钟时间时吞吐缺失，缺失不表示 0。`,
    `聚合吞吐 = 成功请求输出总量 ÷ 档位墙钟秒数；成功请求速率 = 成功请求数 ÷ 档位墙钟秒数。CSV 单请求输出速度 = 输出量 ÷ 完整请求秒数（含首响应等待）。`,
    ``,
    `|并发|已结束|成功|失败|超时|取消|首正文 P50 ms|P50 ms|P90 ms|P95 ms|Token/s|字符/s|成功请求/s|usage 样本|`,
    `|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`,
    ...benchmarkSummary(run).map(
      (s) =>
        `|${[s.concurrency, s.attempted, s.success, s.failed, s.timeout, s.cancelled, s.firstP50?.toFixed(1) ?? "—", s.p50?.toFixed(1) ?? "—", s.p90?.toFixed(1) ?? "—", s.p95?.toFixed(1) ?? "—", s.tokensPerSecond?.toFixed(2) ?? "—", s.charactersPerSecond?.toFixed(2) ?? "—", s.requestsPerSecond?.toFixed(2) ?? "—", `${s.usageSamples}/${s.success}`].join("|")}|`,
    ),
  ].join("\n");
}
