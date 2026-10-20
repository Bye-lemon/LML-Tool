import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { CodePreview } from "@/components/ui/code-highlight";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import {
  DataGridCaption,
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { downloadBlob } from "@/lib/browser-download";
import { useNlpDataset } from "@/lib/nlp-dataset";
import { useNlpResource } from "@/lib/nlp-resources";
import {
  benchmarkToCsv,
  cancelTokenizerBenchmark,
  compareBenchmarkModels,
  createBenchmarkRequest,
  isBenchmarkStale,
  refreshTokenizerBenchmark,
  startTokenizerBenchmark,
  useTokenizerBenchmark,
} from "@/lib/nlp-tokenizer-benchmark";
import { downloadNlpJson } from "@/lib/nlp-tokenizer-report";
import { isTauriRuntime } from "@/lib/tools-constants";
import type { BenchmarkSummary, TokenizerInfo } from "@/types/nlp";
import { Download, Play, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DatasetInput } from "./DatasetInput";
import { TextTransfer } from "./TextTransfer";

let preparedModels: string[] = [];
let preparedBudget = 2048;
let preparedSkipSpecial = true;
const number = (value: number | null | undefined, digits = 0) =>
  value == null ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: digits });
const percent = (value: number | null | undefined) => (value == null ? "不可测" : `${number(value * 100, 2)}%`);
function SummaryCells({ stats }: { stats: BenchmarkSummary }) {
  return (
    <>
      <DataGridCell className="p-2 font-mono">{number(stats.total_tokens)}</DataGridCell>
      <DataGridCell className="p-2 font-mono">
        {number(stats.characters_per_token, 2)} / {number(stats.bytes_per_token, 2)}
      </DataGridCell>
      <DataGridCell className="p-2 font-mono whitespace-nowrap">
        {number(stats.mean, 2)} / {number(stats.p50)} / {number(stats.p95)} / {number(stats.p99)} / {number(stats.max)}
      </DataGridCell>
      <DataGridCell className="p-2 font-mono whitespace-nowrap">
        {stats.over_budget} · {percent(stats.over_budget_ratio)}
      </DataGridCell>
      <DataGridCell className="p-2 font-mono whitespace-nowrap">
        {stats.roundtrip_losses} / {stats.roundtrip_tested} · {percent(stats.roundtrip_loss_ratio)}
      </DataGridCell>
      <DataGridCell className="p-2 font-mono whitespace-nowrap">
        {stats.success} / {stats.empty} / {stats.failed}
      </DataGridCell>
    </>
  );
}
const summaryHeaders = [
  "总 Tokens",
  "码点 / 字节每 Token",
  "均值 / P50 / P95 / P99 / Max",
  "超预算条数 · 比例",
  "往返变化 / 已解码",
  "成功 / 空 / 失败",
];

export function TokenizerCorpusBenchmark({
  cached,
  special,
  scope = "/nlp",
  showInput = true,
}: {
  cached: TokenizerInfo[];
  special: boolean;
  scope?: string;
  showInput?: boolean;
}) {
  const task = useTokenizerBenchmark();
  const dataset = useNlpDataset(scope);
  const [chosen, setChosen] = useState<string[]>(preparedModels);
  const [budget, setBudget] = useState(preparedBudget);
  const [skipSpecial, setSkipSpecial] = useState(preparedSkipSpecial);
  const [error, setError] = useState("");
  const [focusedModel, setFocusedModel] = useState("");
  const [group, setGroup] = useState("all");
  const [sampleView, setSampleView] = useState("tail");
  const [selectedSample, setSelectedSample] = useState<number | null>(null);
  const models = useMemo(
    () =>
      chosen.length
        ? chosen.filter((model) => cached.some((item) => item.model === model))
        : cached.slice(0, 2).map((item) => item.model),
    [chosen, cached],
  );
  const options = { special, contextBudget: budget, decodeSkipSpecial: skipSpecial };
  const report = task.report;
  const stale = report ? isBenchmarkStale(report, dataset.manifest, models, options) : false;
  const activeModel = report?.models.find((model) => model.model === focusedModel) ?? report?.models[0];
  const comparisons = useMemo(() => (report ? compareBenchmarkModels(report) : []), [report]);
  const minimums = useMemo(() => {
    const metrics = new Map<number, { min: number; count: number }>();
    for (const model of report?.models ?? [])
      for (const row of model.rows)
        if (row.tokens !== null && row.tokens > 0) {
          const prev = metrics.get(row.sample);
          metrics.set(row.sample, { min: Math.min(prev?.min ?? Infinity, row.tokens), count: (prev?.count ?? 0) + 1 });
        }
    return metrics;
  }, [report]);
  function inflation(sample: number, tokens: number | null) {
    const metric = minimums.get(sample);
    return tokens !== null && metric && metric.count >= 2 ? tokens / metric.min : null;
  }
  const sampleRows = (activeModel?.rows ?? [])
    .filter((row) => {
      if (group !== "all" && JSON.stringify(report?.request.samples[row.sample].group) !== group) return false;
      if (sampleView === "budget") return row.over_budget === true;
      if (sampleView === "roundtrip") return row.roundtrip_equal === false || !!row.decode_error;
      if (sampleView === "issues")
        return row.error || row.tokens === 0 || (row.unknown ?? 0) > 0 || (inflation(row.sample, row.tokens) ?? 0) > 1;
      return true;
    })
    .sort((a, b) =>
      sampleView === "issues"
        ? Number(!!b.error) - Number(!!a.error) ||
          (inflation(b.sample, b.tokens) ?? 0) - (inflation(a.sample, a.tokens) ?? 0) ||
          (b.unknown ?? 0) - (a.unknown ?? 0)
        : (b.tokens ?? -1) - (a.tokens ?? -1) || a.sample - b.sample,
    );
  const sample = selectedSample !== null ? report?.request.samples[selectedSample] : null;
  const selectedRow = activeModel?.rows.find((row) => row.sample === selectedSample);
  const getReport = useCallback(() => JSON.stringify(report, null, 2), [report]);
  useNlpResource({
    source: "Tokenizer 数据集评估报告",
    kind: "json",
    enabled: !!report,
    getText: getReport,
    filename: "tokenizer-dataset-benchmark.json",
    description: "已完成任务快照：固定样本、模型 commit、分组、预算、词频、往返变化与逐行结果。",
  });
  useEffect(() => {
    if (isTauriRuntime()) void refreshTokenizerBenchmark();
  }, []);
  useEffect(() => {
    preparedModels = chosen.length ? chosen : models;
    preparedBudget = budget;
    preparedSkipSpecial = skipSpecial;
  }, [chosen, models, budget, skipSpecial]);
  function start() {
    try {
      setError("");
      setSelectedSample(null);
      setGroup("all");
      void startTokenizerBenchmark(createBenchmarkRequest(dataset.records, dataset.manifest, models, options));
    } catch (e) {
      setError(String(e));
    }
  }
  function exportCsv() {
    if (!report) return;
    downloadBlob(
      new Blob([benchmarkToCsv(report)], { type: "text/csv;charset=utf-8" }),
      "tokenizer-dataset-benchmark.csv",
    );
  }
  return (
    <section className="mt-5 space-y-5" aria-label="数据集 Tokenizer 评估">
      {showInput && <DatasetInput scope={scope} label="分词评估数据集" allowId allowGroup />}
      <div className="bg-card space-y-4 rounded-xl border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">评估参数</h2>
          <span className="text-muted-foreground text-xs">固定 {dataset.records.length} 条样本 · Rust 后台批处理</span>
        </div>
        {!isTauriRuntime() && (
          <Alert role="note">
            <AlertDescription>数据集导入可在浏览器完成；真实评估需要桌面端缓存 Tokenizer。</AlertDescription>
          </Alert>
        )}
        {chosen.length > models.length && (
          <Alert role="note">
            <AlertDescription>缓存模型列表已变化，已排除不可用选择，请重新确认模型。</AlertDescription>
          </Alert>
        )}
        <div className="responsive-panels">
          <div className="space-y-3">
            <h3 className="text-sm font-medium">选择 1–4 个缓存模型</h3>
            <div className="max-h-48 space-y-2 overflow-auto">
              {cached.map((item) => (
                <label key={item.model} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={models.includes(item.model)}
                    disabled={task.busy || (!models.includes(item.model) && models.length >= 4)}
                    onCheckedChange={(e) => {
                      if (!(e === true) && models.length === 1) return;
                      setChosen(e === true ? [...models, item.model] : models.filter((model) => model !== item.model));
                    }}
                  />
                  <span className="break-all">{item.model}</span>
                  <span className="text-muted-foreground text-xs">{item.algorithm}</span>
                </label>
              ))}
              {!cached.length && <p className="text-muted-foreground text-sm">请先在上方下载并缓存 Tokenizer。</p>}
            </div>
          </div>
          <div className="space-y-3">
            <label htmlFor="tokenizer-context-budget" className="block space-y-1 text-sm">
              <span>上下文预算（Tokens）</span>
              <Input
                id="tokenizer-context-budget"
                aria-label="上下文预算 Tokens"
                type="number"
                min={1}
                max={1048576}
                value={budget}
                disabled={task.busy}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="max-w-48 font-mono"
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={skipSpecial}
                disabled={task.busy}
                onCheckedChange={(e) => setSkipSpecial(e === true)}
              />
              解码时跳过特殊 Token
            </label>
            <p className="text-muted-foreground text-xs">
              编码添加特殊 Token：{special ? "开启" : "关闭"}。预算包括实际编码中的特殊
              Token，不预留回答空间，不自动读取模型上下文上限。
            </p>
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          最多 5,000 条样本、100 个显式分组、16 MiB 请求。单条超过 64 KiB 计为失败；不做截断与
          padding。分组仅使用明确选择的元数据字段。
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={task.busy || dataset.busy || !dataset.records.length || !models.length || !isTauriRuntime()}
            onClick={start}
          >
            <Play className="size-4" />
            {task.busy ? "后台评估中…" : "开始评估"}
          </Button>
          {task.busy && (
            <Button
              variant="outline"
              disabled={task.progress?.phase === "cancelling"}
              onClick={() => void cancelTokenizerBenchmark()}
            >
              <Square className="size-4" />
              {task.progress?.phase === "cancelling" ? "等待当前批次结束" : "取消"}
            </Button>
          )}
        </div>
      </div>
      {(error || task.error) && (
        <Alert variant="destructive">
          <AlertDescription>{error || task.error}</AlertDescription>
        </Alert>
      )}
      {task.progress && (
        <div className="space-y-2 rounded-lg border p-3" role="status">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span>
              {task.progress.phase === "queued"
                ? "等待计算资源"
                : task.busy
                  ? "后台运行"
                  : task.progress.phase === "cancelled"
                    ? "已取消，保留部分结果"
                    : task.progress.phase === "failed"
                      ? "评估失败"
                      : "评估完成"}{" "}
              · {task.progress.current_model}
            </span>
            <span>
              {task.progress.completed} / {task.progress.total} 模型 × 样本
            </span>
          </div>
          <Progress
            aria-label="语料评估进度"
            max={task.progress.total || 1}
            value={task.progress.completed}
            className="h-2 w-full"
          />
          <p className="text-muted-foreground text-xs">
            切换模式或页面后继续运行。取消在当前批次结束后生效；关闭应用会终止。
          </p>
        </div>
      )}
      {report && (
        <>
          {stale && (
            <Alert role="note">
              <AlertDescription>
                数据集、采样或参数已更改；下方为先前任务快照。导出保留该快照，点击开始评估更新结果。
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              评估结果 · {report.request.samples.length} 条记录{report.cancelled ? " · 部分完成" : ""}
            </h2>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => downloadNlpJson("tokenizer-dataset-benchmark.json", report)}
              >
                <Download className="size-4" />
                保存 JSON 报告
              </Button>
              <Button size="sm" variant="outline" onClick={exportCsv}>
                CSV 逐行指标
              </Button>
            </div>
          </div>
          <DataGridScrollRegion
            label="语料分词评估统计，可横向滚动"
            axis="horizontal"
            className="rounded-lg border"
            focusable={report.models.length > 0}
          >
            <DataGridRecords
              unwrapped
              aria-label="语料分词评估统计"
              className="w-full text-left text-xs"
              records={report.models.map((model, __gridIndex) => {
                return {
                  id: String(model.model),
                  cells: [
                    <DataGridHead scope="row" className="h-auto p-2 font-medium">
                      <span className="block">{model.model}</span>
                      <span className="text-muted-foreground font-normal">{model.algorithm}</span>
                    </DataGridHead>,
                    <SummaryCells stats={model.summary} />,
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => (
                    <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                  ),
                };
              })}
              header={
                <>
                  <DataGridCaption className="sr-only">语料分词评估统计</DataGridCaption>
                  <DataGridHeader className="bg-muted/40">
                    <DataGridRow>
                      {["模型 / 算法", ...summaryHeaders].map((h) => (
                        <DataGridHead key={h} scope="col" className="p-2 whitespace-nowrap">
                          {h}
                        </DataGridHead>
                      ))}
                    </DataGridRow>
                  </DataGridHeader>
                </>
              }
            />
          </DataGridScrollRegion>
          <p className="text-muted-foreground text-xs">
            超预算：实际 Token 数 &gt; {report.request.context_budget}；比例分母为成功非空样本。分位数采用
            nearest-rank。往返变化分母为解码成功样本，按原文精确比较，跳过特殊 Token：
            {report.request.decode_skip_special ? "是" : "否"}。空白、无效与失败不作为零 Token 成功样本。
          </p>
          {comparisons.length > 0 && (
            <details className="rounded-lg border p-4" open>
              <summary className="cursor-pointer text-sm font-medium">模型差异 · 仅比较共同编码成功样本</summary>
              <DataGridScrollRegion label="分词模型差异统计，可横向滚动" axis="horizontal" className="mt-3">
                <DataGridRecords
                  unwrapped
                  aria-label="分词模型差异统计"
                  className="w-full text-left text-xs"
                  records={comparisons.map((pair, __gridIndex) => {
                    return {
                      id: String(`${pair.left}:${pair.right}`),
                      cells: [
                        <DataGridHead scope="row" className="h-auto p-2 font-normal">
                          {pair.left} → {pair.right}
                        </DataGridHead>,
                        <DataGridCell className="p-2">{pair.common}</DataGridCell>,
                        <DataGridCell className="p-2">
                          {pair.leftTokens} / {pair.rightTokens}
                        </DataGridCell>,
                        <DataGridCell className="p-2">{number(pair.ratio, 3)}×</DataGridCell>,
                        <DataGridCell className="p-2">{number(pair.meanDelta, 2)}</DataGridCell>,
                        <DataGridCell className="p-2">
                          {pair.longer} / {pair.shorter} / {pair.equal}
                        </DataGridCell>,
                        <DataGridCell className="p-2">
                          {pair.leftOver} / {pair.rightOver}
                        </DataGridCell>,
                      ],
                      renderRow: (__gridCells: DataGridRowContent) => (
                        <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                      ),
                    };
                  })}
                  header={
                    <>
                      <DataGridHeader>
                        <DataGridRow>
                          {[
                            "A → B",
                            "共同样本",
                            "总 Tokens A / B",
                            "B / A",
                            "平均每条 B−A",
                            "B 更长 / 更短 / 相同",
                            "超预算 A / B",
                          ].map((h) => (
                            <DataGridHead key={h} scope="col" className="p-2 whitespace-nowrap">
                              {h}
                            </DataGridHead>
                          ))}
                        </DataGridRow>
                      </DataGridHeader>
                    </>
                  }
                />
              </DataGridScrollRegion>
              <p className="text-muted-foreground mt-2 text-xs">
                失败模型或失败行不会填成 0；不同模型的编码效率不能作为模型质量排名。
              </p>
            </details>
          )}
          <section className="bg-card space-y-4 rounded-xl border p-5" aria-label="模型详细指标">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-medium">模型详情与样本检查</h3>
              <NativeSelect
                aria-label="查看异常样本模型"
                className="bg-background max-w-full rounded border p-2 text-sm"
                value={activeModel?.model ?? ""}
                onChange={(e) => {
                  setFocusedModel(e.target.value);
                  setSelectedSample(null);
                  setGroup("all");
                }}
              >
                {report.models.map((model) => (
                  <NativeSelectOption key={model.model}>{model.model}</NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            {activeModel?.error && (
              <Alert variant="destructive">
                <AlertDescription>{activeModel.error}</AlertDescription>
              </Alert>
            )}
            {activeModel && (
              <>
                <div className="responsive-metrics">
                  <div className="rounded-lg border p-3">
                    <p className="text-xs">UNK / 非特殊 Token</p>
                    <p className="mt-1 font-mono text-lg">
                      {activeModel.unknown_id === null
                        ? "不可测"
                        : `${number(activeModel.summary.unknown_tokens)} / ${number(activeModel.summary.content_tokens)}`}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {percent(activeModel.summary.unknown_ratio)} · ID {number(activeModel.unknown_id)}
                    </p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-xs">观察到的不同词表 ID / 完整词表</p>
                    <p className="mt-1 font-mono text-lg">
                      {activeModel.observed_vocab_ids} / {number(activeModel.vocab_size)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {percent(activeModel.observed_vocab_ratio)} · 不含自动特殊 Token 的观测
                    </p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-xs">超出预算 Token 总数 / 解码失败</p>
                    <p className="mt-1 font-mono text-lg">
                      {activeModel.summary.excess_tokens} / {activeModel.summary.decode_failed}
                    </p>
                    <p className="text-muted-foreground text-xs">Subword 碎片率与字节回退率：不可测</p>
                  </div>
                </div>
                <p className="text-muted-foreground text-xs">{activeModel.observability_note}</p>
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">显式分组统计 · {activeModel.groups.length} 组</summary>
                  <DataGridScrollRegion
                    label="分词显式分组统计，可键盘滚动"
                    className="mt-3 max-h-72"
                    focusable={activeModel.groups.length > 0}
                  >
                    <DataGridRecords
                      unwrapped
                      aria-label="分词显式分组统计"
                      className="w-full text-left text-xs"
                      records={activeModel.groups.map((item, __gridIndex) => {
                        return {
                          id: String(JSON.stringify(item.group)),
                          cells: [
                            <DataGridHead scope="row" className="h-auto p-2 font-normal">
                              {item.group ?? "（未设置 / 缺失分组）"}
                            </DataGridHead>,
                            <SummaryCells stats={item.summary} />,
                          ],
                          renderRow: (__gridCells: DataGridRowContent) => (
                            <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                          ),
                        };
                      })}
                      header={
                        <>
                          <DataGridHeader>
                            <DataGridRow>
                              {["分组", ...summaryHeaders].map((h) => (
                                <DataGridHead key={h} scope="col" className="p-2 whitespace-nowrap">
                                  {h}
                                </DataGridHead>
                              ))}
                            </DataGridRow>
                          </DataGridHeader>
                        </>
                      }
                    />
                  </DataGridScrollRegion>
                </details>
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">
                    Token 频率 · 前 {activeModel.token_frequencies.length} 个
                    {activeModel.frequencies_truncated ? "（列表截断，unique 统计完整）" : ""}
                  </summary>
                  <p className="text-muted-foreground mt-2 text-xs">
                    仅计非特殊编码位置，包含实际 UNK；频率降序、相同频率按 ID 升序。最多 200 项，词片段最多 256 UTF-8
                    字节。
                  </p>
                  <DataGridScrollRegion
                    label="分词 Token 频率，可键盘滚动"
                    className="mt-2 max-h-72"
                    focusable={activeModel.token_frequencies.length > 0}
                  >
                    <DataGridRecords
                      unwrapped
                      aria-label="分词 Token 频率"
                      className="w-full text-left text-xs"
                      records={activeModel.token_frequencies.map((token, __gridIndex) => {
                        return {
                          id: String(token.id),
                          cells: [
                            <DataGridHead scope="row" className="h-auto p-2 font-mono font-normal">
                              {token.id}
                            </DataGridHead>,
                            <DataGridCell className="p-2 font-mono whitespace-pre-wrap">
                              {token.token}
                              {token.token_truncated ? "…（截断）" : ""}
                            </DataGridCell>,
                            <DataGridCell className="p-2">{token.count}</DataGridCell>,
                            <DataGridCell className="p-2">
                              {percent(
                                activeModel.summary.content_tokens
                                  ? token.count / activeModel.summary.content_tokens
                                  : null,
                              )}
                            </DataGridCell>,
                          ],
                          renderRow: (__gridCells: DataGridRowContent) => (
                            <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                          ),
                        };
                      })}
                      header={
                        <>
                          <DataGridHeader>
                            <DataGridRow>
                              {["ID", "词表片段", "出现次数", "非特殊 Token 占比"].map((h) => (
                                <DataGridHead key={h} scope="col" className="p-2">
                                  {h}
                                </DataGridHead>
                              ))}
                            </DataGridRow>
                          </DataGridHeader>
                        </>
                      }
                    />
                  </DataGridScrollRegion>
                </details>
                <div className="flex flex-wrap items-center gap-3">
                  <NativeSelect
                    aria-label="评估样本视图"
                    className="bg-background rounded border p-2 text-sm"
                    value={sampleView}
                    onChange={(e) => {
                      setSampleView(e.target.value);
                      setSelectedSample(null);
                    }}
                  >
                    <NativeSelectOption value="tail">Token 长度尾部</NativeSelectOption>
                    <NativeSelectOption value="budget">超出上下文预算</NativeSelectOption>
                    <NativeSelectOption value="roundtrip">往返变化 / 解码失败</NativeSelectOption>
                    <NativeSelectOption value="issues">膨胀 / UNK / 编码失败</NativeSelectOption>
                  </NativeSelect>
                  <NativeSelect
                    aria-label="评估样本分组"
                    className="bg-background max-w-full rounded border p-2 text-sm"
                    value={group}
                    onChange={(e) => {
                      setGroup(e.target.value);
                      setSelectedSample(null);
                    }}
                  >
                    <NativeSelectOption value="all">所有分组</NativeSelectOption>
                    {activeModel.groups.map((item) => (
                      <NativeSelectOption key={JSON.stringify(item.group)} value={JSON.stringify(item.group)}>
                        {item.group ?? "（未设置 / 缺失分组）"}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <span className="text-muted-foreground text-xs">匹配 {sampleRows.length} 条，展示前 50 条</span>
                </div>
                <div className="max-h-80 space-y-2 overflow-auto">
                  {sampleRows.slice(0, 50).map((row) => {
                    const input = report.request.samples[row.sample];
                    return (
                      <Button
                        variant="ghost"
                        size="bare"
                        type="button"
                        key={row.sample}
                        aria-pressed={selectedSample === row.sample}
                        onClick={() => setSelectedSample(row.sample)}
                        className={`w-full rounded border p-3 text-left text-xs ${selectedSample === row.sample ? "border-foreground bg-muted" : "hover:bg-muted/40"}`}
                      >
                        <span className="block font-medium">
                          #{row.sample + 1} · {input.file}:{input.line}
                          {input.id ? ` · ID ${input.id}` : ""} ·{" "}
                          {row.error ??
                            `${number(row.tokens)} Tokens · ${number(inflation(row.sample, row.tokens), 2)}×`}
                          {row.over_budget ? ` · 超出 ${row.excess_tokens}` : ""}
                          {row.roundtrip_equal === false ? " · 往返变化" : ""}
                        </span>
                        <span className="text-muted-foreground mt-1 block truncate">
                          {input.text ?? input.error ?? "非文本记录"}
                        </span>
                      </Button>
                    );
                  })}
                  {!sampleRows.length && <p className="text-muted-foreground p-3 text-sm">当前筛选没有记录。</p>}
                </div>
                {sample && (
                  <div className="responsive-cards border-t pt-4">
                    <div>
                      <h4 className="mb-2 text-xs font-medium">
                        原文 · {sample.file}:{sample.line}
                      </h4>
                      <pre className="max-h-60 overflow-auto rounded border p-3 text-xs break-all whitespace-pre-wrap">
                        {sample.text ?? sample.error ?? "非文本字段"}
                      </pre>
                      {sample.text !== null && <TextTransfer text={sample.text} source="Tokenizer 评估选中原文" />}
                    </div>
                    <div>
                      <h4 className="mb-2 text-xs font-medium">实际解码结果</h4>
                      <pre className="max-h-60 overflow-auto rounded border p-3 text-xs break-all whitespace-pre-wrap">
                        {selectedRow?.decoded_preview ??
                          (selectedRow?.roundtrip_equal
                            ? sample.text
                            : (selectedRow?.decode_error ??
                              "此行没有解码预览。每模型仅保存前 100 条变化样本；完整一致性标记仍保留。"))}
                      </pre>
                      {selectedRow?.decoded_truncated && (
                        <p className="text-muted-foreground mt-2 text-xs">
                          预览未保存或超过 2 KiB；原解码长度 {number(selectedRow.decoded_bytes)} 字节。
                        </p>
                      )}
                      {selectedRow?.decoded_preview !== null && selectedRow?.decoded_preview !== undefined && (
                        <TextTransfer
                          text={selectedRow.decoded_preview}
                          source={
                            selectedRow.decoded_truncated ? "Tokenizer 解码预览（已截断）" : "Tokenizer 实际解码文本"
                          }
                        />
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
          <details className="rounded-lg border p-4">
            <summary className="cursor-pointer text-sm">
              实验元数据 · 文件 SHA-256、采样 seed、模型 commit 和参数
            </summary>
            <CodePreview
              className="mt-3 max-h-72 overflow-auto text-xs whitespace-pre-wrap"
              text={JSON.stringify(
                {
                  dataset: report.request.dataset_manifest,
                  contextBudget: report.request.context_budget,
                  special: report.request.special,
                  decodeSkipSpecial: report.request.decode_skip_special,
                  models: report.models.map(({ model, revision, tokenizer_sha256, unknown_id }) => ({
                    model,
                    revision,
                    tokenizer_sha256,
                    unknown_id,
                  })),
                },
                null,
                2,
              )}
            />
          </details>
        </>
      )}
    </section>
  );
}
