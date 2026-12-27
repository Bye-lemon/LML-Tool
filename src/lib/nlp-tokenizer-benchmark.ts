import { createStore, useSelector } from "@tanstack/react-store";
import { setDesktopTask } from "@/lib/desktop-tasks";
import { showSystemNotification } from "@/lib/system-notification";
import type { DatasetRecord, DatasetManifest } from "./nlp-dataset";
import type { BenchmarkProgress, BenchmarkReport, BenchmarkRequest } from "@/types/nlp";
import { commands as spectaCommands, type Value } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export interface BenchmarkOptions {
  special: boolean;
  contextBudget: number;
  decodeSkipSpecial: boolean;
}
interface State {
  progress: BenchmarkProgress | null;
  report: BenchmarkReport | null;
  busy: boolean;
  error: string;
}
const benchmarkStore = createStore<State>({ progress: null, report: null, busy: false, error: "" });
let timer: ReturnType<typeof setTimeout> | undefined;
let polling = false;
function publish(patch: Partial<State>) {
  const wasBusy = benchmarkStore.get().busy;
  benchmarkStore.setState((state) => ({ ...state, ...patch }));
  const state = benchmarkStore.get();
  setDesktopTask(
    "tokenizer-benchmark",
    state.busy
      ? {
          state: "running",
          progress: state.progress?.total ? (state.progress.completed / state.progress.total) * 100 : undefined,
        }
      : null,
  );
  if (wasBusy && !state.busy && state.progress?.phase === "complete") {
    void showSystemNotification("分词评估完成", "评估结果已就绪。", "/nlp");
  }
}
export function useTokenizerBenchmark() {
  return useSelector(benchmarkStore, (state) => state);
}

/** Polling belongs to the module, so leaving a page never interrupts the Rust task. */
export async function refreshTokenizerBenchmark() {
  if (polling) return;
  polling = true;
  try {
    const progress = (await wrapSpecta(spectaCommands.nlpBenchmarkStatus())) as BenchmarkProgress | null;
    if (!progress) return;
    const busy = progress.phase === "queued" || progress.phase === "running" || progress.phase === "cancelling";
    publish({
      progress,
      busy,
      error: progress.error ?? "",
      report: benchmarkStore.get().report?.id === progress.id ? benchmarkStore.get().report : null,
    });
    if (!busy && progress.phase !== "failed" && benchmarkStore.get().report?.id !== progress.id) {
      const report = (await wrapSpecta(spectaCommands.nlpBenchmarkResult(progress.id))) as BenchmarkReport;
      if (benchmarkStore.get().progress?.id === progress.id) publish({ report });
    }
  } catch (e) {
    publish({ error: String(e) });
  } finally {
    polling = false;
    if (timer) clearTimeout(timer);
    if (benchmarkStore.get().busy) timer = setTimeout(() => void refreshTokenizerBenchmark(), 500);
  }
}
export async function startTokenizerBenchmark(request: BenchmarkRequest) {
  if (benchmarkStore.get().busy) return;
  publish({ busy: true, error: "", report: null, progress: null });
  try {
    const id = await wrapSpecta(
      spectaCommands.nlpBenchmarkStart({
        ...request,
        dataset_manifest: request.dataset_manifest as unknown as Value,
      }),
    );
    publish({
      progress: {
        id,
        phase: "running",
        completed: 0,
        total: request.samples.length * request.models.length,
        current_model: "",
        error: null,
      },
    });
    await refreshTokenizerBenchmark();
  } catch (e) {
    publish({ busy: false, error: String(e) });
  }
}
export async function cancelTokenizerBenchmark() {
  const state = benchmarkStore.get();
  if (!state.progress) return;
  try {
    await wrapSpectaVoid(spectaCommands.nlpBenchmarkCancel(state.progress.id));
    await refreshTokenizerBenchmark();
  } catch (e) {
    publish({ error: String(e) });
  }
}

export function createBenchmarkRequest(
  records: DatasetRecord[],
  manifest: DatasetManifest,
  models: string[],
  options: BenchmarkOptions,
): BenchmarkRequest {
  if (models.length < 1 || models.length > 4 || new Set(models).size !== models.length)
    throw new Error("请选择 1–4 个不同的 Tokenizer");
  if (!records.length || records.length > 5000) throw new Error("每次评估需要 1–5000 条固定样本");
  if (!Number.isInteger(options.contextBudget) || options.contextBudget < 1 || options.contextBudget > 1048576)
    throw new Error("上下文预算须为 1–1048576 Tokens");
  const groups = new Set(records.map((row) => row.group).filter((group) => group !== null));
  if (groups.size > 100) throw new Error("每次评估最多 100 个显式分组，请缩小范围");
  if ([...groups].some((group) => new TextEncoder().encode(group).length > 1024))
    throw new Error("分组值最多 1024 UTF-8 字节");
  const samples = records.map(({ key, id, group, file, line, text, error }) => ({
    source_field: manifest.inputFiles[Number(key.split(":")[0])]?.field ?? null,
    key,
    id,
    group,
    file,
    line,
    text,
    error,
  }));
  const request: BenchmarkRequest = {
    models: [...models],
    samples,
    special: options.special,
    context_budget: options.contextBudget,
    decode_skip_special: options.decodeSkipSpecial,
    dataset_manifest: structuredClone(manifest),
    sources: manifest.inputFiles.map(({ name, field, total, parsed, limited }) => ({
      file: name,
      field,
      total,
      parsed,
      limited,
    })),
  };
  if (new TextEncoder().encode(JSON.stringify(request)).length > 16 * 1024 * 1024)
    throw new Error("评估请求上限 16 MiB，请减少样本条数");
  return request;
}
export function isBenchmarkStale(
  report: BenchmarkReport,
  manifest: DatasetManifest,
  models: string[],
  options: BenchmarkOptions,
) {
  return (
    report.request.dataset_manifest?.fingerprint !== manifest.fingerprint ||
    JSON.stringify(report.request.models) !== JSON.stringify(models) ||
    report.request.special !== options.special ||
    report.request.context_budget !== options.contextBudget ||
    report.request.decode_skip_special !== options.decodeSkipSpecial
  );
}
/** Compare only the same successfully encoded rows; model failures never become zero tokens. */
export function compareBenchmarkModels(report: BenchmarkReport) {
  const comparisons: {
    left: string;
    right: string;
    common: number;
    leftTokens: number;
    rightTokens: number;
    meanDelta: number | null;
    ratio: number | null;
    longer: number;
    shorter: number;
    equal: number;
    leftOver: number;
    rightOver: number;
  }[] = [];
  for (let i = 0; i < report.models.length; i++)
    for (let j = i + 1; j < report.models.length; j++) {
      const left = report.models[i],
        right = report.models[j];
      const rightRows = new Map(right.rows.map((row) => [row.sample, row]));
      let common = 0,
        leftTokens = 0,
        rightTokens = 0,
        longer = 0,
        shorter = 0,
        equal = 0,
        leftOver = 0,
        rightOver = 0;
      for (const row of left.rows) {
        const other = rightRows.get(row.sample);
        if (row.tokens === null || !other || other.tokens === null) continue;
        common++;
        leftTokens += row.tokens;
        rightTokens += other.tokens;
        if (other.tokens > row.tokens) longer++;
        else if (other.tokens < row.tokens) shorter++;
        else equal++;
        if (row.over_budget) leftOver++;
        if (other.over_budget) rightOver++;
      }
      comparisons.push({
        left: left.model,
        right: right.model,
        common,
        leftTokens,
        rightTokens,
        meanDelta: common ? (rightTokens - leftTokens) / common : null,
        ratio: leftTokens > 0 ? rightTokens / leftTokens : null,
        longer,
        shorter,
        equal,
        leftOver,
        rightOver,
      });
    }
  return comparisons;
}

function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function benchmarkToCsv(report: BenchmarkReport) {
  const header = [
    "model",
    "revision",
    "tokenizer_sha256",
    "add_special_tokens",
    "context_budget",
    "decode_skip_special",
    "cancelled",
    "sample_index",
    "sample_scope",
    "source_field",
    "file",
    "line",
    "key",
    "id",
    "group",
    "tokens",
    "content_tokens",
    "unknown_tokens",
    "characters",
    "utf8_bytes",
    "empty",
    "error",
    "over_budget",
    "excess_tokens",
    "roundtrip_equal",
    "decode_error",
    "decoded_preview",
    "decoded_bytes",
    "decoded_truncated",
    "text",
  ];
  const rows = report.models.flatMap((model) =>
    model.rows.map((row) => {
      const sample = report.request.samples[row.sample];
      return [
        model.model,
        model.revision,
        model.tokenizer_sha256,
        report.request.special,
        report.request.context_budget,
        report.request.decode_skip_special,
        report.cancelled,
        row.sample + 1,
        JSON.stringify(report.request.dataset_manifest?.sampling ?? { selected: report.request.samples.length }),
        sample.source_field,
        sample.file,
        sample.line,
        sample.key,
        sample.id,
        sample.group,
        row.tokens,
        row.content_tokens,
        row.unknown,
        row.characters,
        row.bytes,
        row.empty,
        row.error,
        row.over_budget,
        row.excess_tokens,
        row.roundtrip_equal,
        row.decode_error,
        row.decoded_preview,
        row.decoded_bytes,
        row.decoded_truncated,
        sample.text,
      ];
    }),
  );
  return "\uFEFF" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
export function rowInflation(report: BenchmarkReport, sample: number, count: number | null) {
  if (count === null) return null;
  const counts = report.models
    .map((model) => model.rows.find((row) => row.sample === sample)?.tokens)
    .filter((value): value is number => value !== null && value !== undefined && value > 0);
  return counts.length >= 2 ? count / Math.min(...counts) : null;
}
