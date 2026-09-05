import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Play, Square, ArrowRight, Download, FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DatasetInput } from "@/components/nlp/DatasetInput";
import { useNlpDataset } from "@/lib/nlp-dataset";
import { useNlpResource } from "@/lib/nlp-resources";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { runPatternEvaluation } from "@/lib/nlp-pattern-evaluation-client";
import {
  compareEvaluation,
  DEFAULT_EVALUATION_RULE,
  DEFAULT_EVALUATION_SETTINGS,
  EVALUATION_LIMITS,
  exportEvaluation,
  evaluationTimingByLength,
  parseEvaluationReplay,
  summarizeEvaluation,
  type EvaluationCase,
  type EvaluationCounts,
  type EvaluationOutcome,
  type EvaluationReport,
  type EvaluationRequest,
  type EvaluationRule,
  type EvaluationSettings,
  type EvaluationSpan,
} from "@/lib/nlp-pattern-evaluation";

const SCOPE = "/nlp/regex";
const ratio = (value: number | null) => (value === null ? "N/A" : `${(100 * value).toFixed(2)}%`);
const statusName = (value: EvaluationOutcome["status"]) =>
  ({
    ok: "成功",
    "input-error": "输入错误",
    "invalid-gold": "标注无效",
    "compile-error": "编译失败",
    "match-error": "匹配失败",
    limit: "容量上限",
    timeout: "超时",
    "not-run": "未执行",
  })[value];
const SAMPLE = [
  {
    text: "使用 Qwen3-0.6B 与 Qwen3。",
    expected_spans: [
      { start: 3, end: 13, label: "model" },
      { start: 16, end: 21, label: "model" },
    ],
  },
  { text: "👋 Qwen3", expected_spans: [{ start: 3, end: 8, label: "model" }] },
  { text: "Qwen 和 Qwen3", expected_spans: [{ start: 7, end: 12, label: "model" }] },
  { text: "没有模型名", expected_spans: [] },
];

function RuleEditor({
  name,
  rule,
  onChange,
}: {
  name: string;
  rule: EvaluationRule;
  onChange: (rule: EvaluationRule) => void;
}) {
  const update = <K extends keyof EvaluationRule>(key: K, value: EvaluationRule[K]) =>
    onChange({ ...rule, [key]: value });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs">
          {name}引擎
          <select
            aria-label={`${name}引擎`}
            className="bg-background block w-full rounded-md border p-2"
            value={rule.method}
            onChange={(e) => update("method", e.target.value as EvaluationRule["method"])}
          >
            <option value="regex">JavaScript RegExp</option>
            <option value="kmp">KMP 单字面量</option>
            <option value="aho">Aho–Corasick 多字面量</option>
            <option value="glob">路径 Glob 子集</option>
          </select>
        </label>
        {rule.method === "regex" ? (
          <label className="space-y-1 text-xs">
            {name}标志
            <Input aria-label={`${name}标志`} value={rule.flags} onChange={(e) => update("flags", e.target.value)} />
          </label>
        ) : (
          <label className="space-y-1 text-xs">
            {name}模式格式
            <select
              aria-label={`${name}模式格式`}
              className="bg-background block w-full rounded-md border p-2"
              value={rule.format}
              onChange={(e) => update("format", e.target.value as EvaluationRule["format"])}
            >
              <option value="lines">每行一个模式</option>
              <option value="json">JSON 模式集合</option>
            </select>
          </label>
        )}
      </div>
      <label className="block space-y-1 text-xs">
        {name}规则
        <Textarea
          aria-label={`${name}规则`}
          value={rule.source}
          onChange={(e) => update("source", e.target.value)}
          className="min-h-28 font-mono text-xs"
        />
      </label>
      {rule.method === "regex" ? (
        <>
          <label className="block space-y-1 text-xs">
            {name}预测标签
            <Input
              aria-label={`${name}预测标签`}
              value={rule.label}
              onChange={(e) => update("label", e.target.value)}
            />
          </label>
          <p className="text-muted-foreground text-xs">
            提取完整匹配而非捕获组，强制全局扫描；保留 y 的粘连语义，零宽匹配向前推进。仅此真实 JS 引擎，不推测 RE2
            等兼容性。
          </p>
        </>
      ) : (
        <>
          <label className="block space-y-1 text-xs">
            {name}重叠策略
            <select
              aria-label={`${name}重叠策略`}
              className="bg-background block w-full rounded-md border p-2"
              value={rule.overlap}
              onChange={(e) => update("overlap", e.target.value as EvaluationRule["overlap"])}
            >
              <option value="all">保留全部重叠</option>
              <option value="leftmost-first">左端优先 · 模式顺序</option>
              <option value="leftmost-longest">左端优先 · 最长</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={rule.ignoreAsciiCase}
              onChange={(e) => update("ignoreAsciiCase", e.target.checked)}
            />
            {name}忽略 ASCII 大小写
          </label>
          <p className="text-muted-foreground text-xs">
            预测标签使用模式集合 label（缺省为模式 ID）。Glob 按完整路径行匹配，仅支持 *、**、?。
          </p>
        </>
      )}
    </div>
  );
}
function MetricCells({ counts }: { counts: EvaluationCounts & { compileMs: number; matchMs: number } }) {
  return (
    <>
      <td className="p-3 font-mono">{counts.tp}</td>
      <td className="p-3 font-mono">{counts.fp}</td>
      <td className="p-3 font-mono">{counts.fn}</td>
      <td className="p-3 font-mono">{ratio(counts.precision)}</td>
      <td className="p-3 font-mono">{ratio(counts.recall)}</td>
      <td className="p-3 font-mono">{ratio(counts.f1)}</td>
      <td className="p-3 font-mono">{counts.compileMs.toFixed(2)}</td>
      <td className="p-3 font-mono">{counts.matchMs.toFixed(2)}</td>
    </>
  );
}

export function PatternEvaluation({
  active,
  onInspect,
}: {
  active: boolean;
  onInspect: (text: string, rule: EvaluationRule) => void;
}) {
  const dataset = useNlpDataset(SCOPE);
  const [current, setCurrent] = useState<EvaluationRule>({ ...DEFAULT_EVALUATION_RULE });
  const [baseline, setBaseline] = useState<EvaluationRule>({ ...DEFAULT_EVALUATION_RULE, source: "Qwen3" });
  const [compare, setCompare] = useState(true);
  const [settings, setSettings] = useState<EvaluationSettings>({ ...DEFAULT_EVALUATION_SETTINGS });
  const [replay, setReplay] = useState<EvaluationRequest | null>(null);
  const [report, setReport] = useState<EvaluationReport | null>(null);
  const [reportKey, setReportKey] = useState<object | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [filter, setFilter] = useState("failures");
  const [selected, setSelected] = useState("");
  const [variant, setVariant] = useState<"current" | "baseline">("current");
  const [visible, setVisible] = useState(50);
  const [spanVisible, setSpanVisible] = useState(200);
  const controller = useRef<AbortController | null>(null);
  const importVersion = useRef(0);
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const cases = useMemo<EvaluationCase[]>(
    () =>
      replay?.cases ??
      dataset.records.map((row) => ({
        key: row.key,
        file: row.file,
        line: row.line,
        text: row.text,
        expected: row.values[settings.goldField],
        error: row.error,
      })),
    [replay, dataset.records, settings.goldField],
  );
  const configurationKey = useMemo(
    () => ({
      current,
      baseline: compare ? baseline : null,
      settings,
      fingerprint: dataset.manifest.fingerprint,
      replay,
    }),
    [current, compare, baseline, settings, dataset.manifest.fingerprint, replay],
  );
  const fresh = reportKey === configurationKey;
  useEffect(() => {
    controller.current?.abort();
    setBusy(false);
    setProgress(0);
    setError("");
  }, [configurationKey]);
  useEffect(
    () => () => {
      controller.current?.abort();
      importVersion.current++;
    },
    [],
  );
  useNlpResource({
    source: "模式数据集标注评测",
    kind: "json",
    filename: "pattern-evaluation.json",
    description: fresh ? "实际样本、gold、规则、预测和严格跨度指标" : "历史评测快照（配置或数据已变化）",
    getText: useCallback(() => (report ? exportEvaluation(report) : ""), [report]),
    enabled: active && !!report,
  });
  const summaries = useMemo(
    () =>
      report
        ? {
            current: summarizeEvaluation(report.rows, "current"),
            baseline: report.request.baseline ? summarizeEvaluation(report.rows, "baseline") : null,
            paired: report.request.baseline ? compareEvaluation(report.rows) : null,
          }
        : null,
    [report],
  );
  const filtered = useMemo(
    () =>
      report?.rows.filter((row) => {
        const outcome = row[variant];
        if (!outcome) return false;
        if (filter === "all") return true;
        if (filter === "execution") return outcome.status !== "ok";
        if (filter === "fp") return outcome.status === "ok" && outcome.fp.length > 0;
        if (filter === "fn") return outcome.status === "ok" && outcome.fn.length > 0;
        return outcome.status !== "ok" || outcome.fp.length > 0 || outcome.fn.length > 0;
      }) ?? [],
    [report, filter, variant],
  );
  const selectedRow = report?.rows.find((row) => row.sample.key === selected);
  const selectedOutcome = selectedRow?.[variant];
  async function run() {
    controller.current?.abort();
    const task = new AbortController();
    controller.current = task;
    setBusy(true);
    setError("");
    setProgress(0);
    const request: EvaluationRequest = {
      cases,
      current,
      ...(compare ? { baseline } : {}),
      settings,
      manifest: replay?.manifest ?? dataset.manifest,
    };
    try {
      const result = await runPatternEvaluation(request, {
        signal: task.signal,
        onProgress: ({ complete, total }) => {
          if (!task.signal.aborted && (complete % 10 === 0 || complete === total)) setProgress(complete);
        },
      });
      if (!task.signal.aborted) {
        setReport(result);
        setReportKey(configurationKey);
        setSelected("");
        setVisible(50);
        setVariant("current");
      }
    } catch (reason) {
      if (!task.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!task.signal.aborted) setBusy(false);
    }
  }
  function download(failuresOnly: boolean) {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([exportEvaluation(report, failuresOnly)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = failuresOnly ? "pattern-failure-cases.json" : "pattern-evaluation.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const update = <K extends keyof EvaluationSettings>(key: K, value: EvaluationSettings[K]) =>
    setSettings((previous) => ({ ...previous, [key]: value }));
  function locate(span: EvaluationSpan) {
    sourceInput.current?.focus();
    sourceInput.current?.setSelectionRange(span.start, span.end);
  }
  return (
    <div hidden={!active} className="space-y-5">
      {active && <DatasetInput scope={SCOPE} label="标注数据集" />}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setReplay(null);
            dataset.setFiles([
              {
                data: parseTextCorpus("模型标注.jsonl", SAMPLE.map((row) => JSON.stringify(row)).join("\n")),
                field: "text",
                idField: "",
                groupField: "",
              },
            ]);
            setSettings({ ...DEFAULT_EVALUATION_SETTINGS });
          }}
        >
          <FlaskConical className="size-3.5" />
          载入跨度标注示例
        </Button>
        <label htmlFor="pattern-evaluation-replay" className="text-xs">
          回放报告 / 失败用例
          <Input
            id="pattern-evaluation-replay"
            aria-label="导入模式评测回放"
            type="file"
            accept=".json"
            disabled={busy}
            className="mt-1 max-w-80"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              const version = ++importVersion.current;
              if (file.size > EVALUATION_LIMITS.replayBytes) {
                setError("回放文件最多 24 MiB。");
                return;
              }
              void file
                .text()
                .then((text) => {
                  if (version !== importVersion.current) return;
                  const next = parseEvaluationReplay(text);
                  setReplay(next);
                  setCurrent(next.current);
                  setBaseline(next.baseline ?? { ...DEFAULT_EVALUATION_RULE });
                  setCompare(!!next.baseline);
                  setSettings(next.settings);
                  setError("");
                })
                .catch((reason) => {
                  if (version === importVersion.current) setError(String(reason));
                });
            }}
          />
        </label>
      </div>
      {replay && (
        <Alert>
          <AlertDescription>
            当前使用回放文件的 {replay.cases.length} 条实际样本和标注；重新运行真实引擎，忽略文件内旧评分。
            <Button size="sm" variant="ghost" onClick={() => setReplay(null)}>
              返回当前数据集
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <h2 className="font-medium">严格跨度评测约定</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-1 text-xs">
            Gold 字段
            <Input
              aria-label="Gold 跨度字段"
              value={settings.goldField}
              disabled={!!replay}
              onChange={(e) => update("goldField", e.target.value)}
              list="pattern-gold-fields"
            />
            <datalist id="pattern-gold-fields">
              {[...new Set(dataset.files.flatMap((file) => file.data.fields))].map((field) => (
                <option key={field} value={field} />
              ))}
            </datalist>
          </label>
          <label className="space-y-1 text-xs">
            Gold 坐标
            <select
              aria-label="Gold 坐标约定"
              className="bg-background block w-full rounded-md border p-2"
              value={settings.coordinates}
              onChange={(e) => update("coordinates", e.target.value as EvaluationSettings["coordinates"])}
            >
              <option value="utf16">UTF-16 单元 [start,end)</option>
              <option value="codepoint">Unicode 码点 [start,end)</option>
            </select>
          </label>
          <label htmlFor="pattern-evaluation-case-budget" className="space-y-1 text-xs">
            单条规则预算 / ms
            <Input
              id="pattern-evaluation-case-budget"
              aria-label="单条规则预算"
              type="number"
              min={50}
              max={2000}
              value={settings.caseTimeoutMs}
              onChange={(e) => update("caseTimeoutMs", Number(e.target.value))}
            />
          </label>
          <label htmlFor="pattern-evaluation-total-budget" className="space-y-1 text-xs">
            整批预算 / ms
            <Input
              id="pattern-evaluation-total-budget"
              aria-label="整批评测预算"
              type="number"
              min={1000}
              max={60000}
              value={settings.totalBudgetMs}
              onChange={(e) => update("totalBudgetMs", Number(e.target.value))}
            />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.matchLabels}
            onChange={(e) => update("matchLabels", e.target.checked)}
          />
          跨度和 label 同时严格匹配
        </label>
        <p className="text-muted-foreground text-xs leading-relaxed">
          字段接受 {`[{"start":0,"end":4,"label":"model"}]`} 或 {`[[0,4]]`}，也接受内容为该数组的 JSON 字符串（适用于
          CSV / Parquet）。[] 表示明确无标注，缺字段不等于负样本。坐标接受整数、Parquet int64 或十进制整数字符串。UTF-16
          和码点都从 0 开始，end 不包含；内部结果统一转为 UTF-16，拒绝切开代理对的 gold。
        </p>
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">指标、失败和执行口径</summary>
          <div className="text-muted-foreground mt-2 space-y-2 leading-relaxed">
            <p>
              严格 [start,end) 一对一计数，不给重叠部分分数；重复预测超出 gold 数量算 FP，重复 gold 也不去重。可选 label
              比较将标签加入匹配键。P=TP/(TP+FP)，R=TP/(TP+FN)，F1=2TP/(2TP+FP+FN)，全部按成功记录汇总的 micro 计数。
            </p>
            <p>
              无预测时 P=N/A；无 gold 时 R=N/A；gold 和预测都空时 F1=N/A，单列正确空样本数，不用 100%
              虚增跨度指标。仅一侧为空时
              F1=0。超时、编译错误、无效标注、容量超限和未执行记录均保留失败状态并排除评分；与基线的 ΔF1
              只比较双方都成功的共同样本。
            </p>
            <p>
              Worker 启动不计编译时间；当前实现逐样本编译，KMP/AC/Glob
              复用单样本真实引擎，编译时间包括空文本预校验及实际编译，匹配包括重叠消解。JS Regex 分开测量构造和
              exec；失败时不补造耗时。单条上限 65,536 UTF-16 / 2,000 gold 与预测跨度；整批文本 4 Mi UTF-16，gold 50,000
              个或 4 Mi JSON 字符，结果累计最多 100,000 个跨度。总预算包含 Worker 启动及恢复。
            </p>
          </div>
        </details>
      </section>
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">规则版本</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />与 Baseline 对比
          </label>
        </div>
        <div className={`grid gap-6 ${compare ? "lg:grid-cols-2" : ""}`}>
          <div className="space-y-3">
            <h3 className="text-sm font-medium">Current</h3>
            <RuleEditor name="Current " rule={current} onChange={setCurrent} />
          </div>
          {compare && (
            <div className="space-y-3 lg:border-l lg:pl-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Baseline</h3>
                <Button size="sm" variant="ghost" onClick={() => setBaseline({ ...current })}>
                  固定当前规则为基线
                </Button>
              </div>
              <RuleEditor name="Baseline " rule={baseline} onChange={setBaseline} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          <Button disabled={busy || dataset.busy || !cases.length} onClick={() => void run()}>
            <Play className="size-4" />
            运行标注评测（{cases.length} 条）
          </Button>
          {busy && (
            <Button
              variant="outline"
              onClick={() => {
                controller.current?.abort();
                setBusy(false);
                setError("评测已取消；未把中断样本计为无匹配。可重新运行。");
              }}
            >
              <Square className="size-4" />
              停止
            </Button>
          )}
          {busy && (
            <span role="status" className="text-muted-foreground text-xs">
              已完成 {progress}/{cases.length} 条
            </span>
          )}
        </div>
      </section>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {report && summaries && (
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-medium">标注评测结果</h2>
              <p className="text-muted-foreground mt-1 text-xs">
                {fresh ? "当前配置" : "历史评测快照 · 配置或数据已变化"} · {report.rows.length} 条 ·{" "}
                {report.elapsedMs.toFixed(1)} ms
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => download(false)}>
                <Download className="size-3.5" />
                导出完整评测
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  ![summaries.current, summaries.baseline].some(
                    (result) => result && result.failed + result.fp + result.fn > 0,
                  )
                }
                onClick={() => download(true)}
              >
                导出失败用例 / 回放
              </Button>
            </div>
          </div>
          <div className="overflow-auto">
            <table className="w-full text-left text-sm" aria-label="严格跨度评测统计">
              <thead className="text-muted-foreground border-b text-xs">
                <tr>
                  {["版本 / 评分范围", "TP", "FP", "FN", "Precision", "Recall", "F1", "编译 ms", "匹配 ms"].map(
                    (label) => (
                      <th key={label} className="p-3 font-medium">
                        {label}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th className="p-3 font-medium">
                    Current · {summaries.current.successful} 成功 / {summaries.current.failed} 失败
                  </th>
                  <MetricCells counts={summaries.current} />
                </tr>
                {summaries.baseline && (
                  <tr>
                    <th className="p-3 font-medium">
                      Baseline · {summaries.baseline.successful} 成功 / {summaries.baseline.failed} 失败
                    </th>
                    <MetricCells counts={summaries.baseline} />
                  </tr>
                )}
                {summaries.paired && (
                  <>
                    <tr className="border-t">
                      <th className="p-3 font-medium">Current · 共同成功 {summaries.paired.records} 条</th>
                      <MetricCells counts={summaries.paired.current} />
                    </tr>
                    <tr>
                      <th className="p-3 font-medium">Baseline · 共同成功 {summaries.paired.records} 条</th>
                      <MetricCells counts={summaries.paired.baseline} />
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground text-xs">
            Current 正确空样本 {summaries.current.emptyCorrect}；成功样本累计编译{" "}
            {summaries.current.compileMs.toFixed(2)} ms / 匹配 {summaries.current.matchMs.toFixed(2)} ms。
            {summaries.paired
              ? `共同成功集合 ΔF1：${summaries.paired.deltaF1 === null ? "N/A" : `${(100 * summaries.paired.deltaF1).toFixed(2)} 个百分点`}。`
              : ""}
          </p>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm">按输入长度检查匹配耗时</summary>
            <p className="text-muted-foreground mt-3 text-xs">
              长度使用 UTF-16，P50/P95 使用
              nearest-rank。每条只运行一次，不是隔离基准；规则命中情况和运行时负载也会影响耗时，不能据此推断复杂度。失败与超时单列，均不按
              0 ms 计入。
            </p>
            <div className="mt-3 overflow-auto">
              <table className="w-full text-left text-xs" aria-label="输入长度与评测耗时">
                <thead>
                  <tr>
                    {["版本 / 长度", "成功 / 总数", "失败 / 超时", "平均编译 ms", "匹配 P50 / P95 / Max ms"].map(
                      (title) => (
                        <th key={title} className="border-b p-2 font-medium">
                          {title}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(["current", "baseline"] as const).flatMap((version) =>
                    evaluationTimingByLength(report.rows, version).map((bucket) => (
                      <tr key={`${version}:${bucket.label}`}>
                        <td className="border-b p-2">
                          {version === "current" ? "Current" : "Baseline"} · {bucket.label}
                        </td>
                        <td className="border-b p-2">
                          {bucket.successful} / {bucket.selected}
                        </td>
                        <td className="border-b p-2">
                          {bucket.failed} / {bucket.timeouts}
                        </td>
                        <td className="border-b p-2 font-mono">{bucket.compileMeanMs?.toFixed(3) ?? "N/A"}</td>
                        <td className="border-b p-2 font-mono">
                          {[bucket.matchP50Ms, bucket.matchP95Ms, bucket.matchMaxMs]
                            .map((value) => value?.toFixed(3) ?? "N/A")
                            .join(" / ")}
                        </td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          </details>
          <div className="flex flex-wrap gap-3">
            <label className="text-xs">
              审核版本
              <select
                aria-label="审核规则版本"
                className="bg-background ml-2 rounded-md border p-2"
                value={variant}
                onChange={(e) => {
                  setVariant(e.target.value as "current" | "baseline");
                  setSelected("");
                }}
              >
                <option value="current">Current</option>
                {report.request.baseline && <option value="baseline">Baseline</option>}
              </select>
            </label>
            <label className="text-xs">
              筛选
              <select
                aria-label="筛选评测失败"
                className="bg-background ml-2 rounded-md border p-2"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setVisible(50);
                }}
              >
                <option value="failures">全部失败 / FP / FN</option>
                <option value="fp">有 FP</option>
                <option value="fn">有 FN</option>
                <option value="execution">执行 / 标注失败</option>
                <option value="all">全部样本</option>
              </select>
            </label>
            <span className="text-muted-foreground self-center text-xs">{filtered.length} 条记录</span>
          </div>
          <div className="max-h-80 divide-y overflow-auto rounded-lg border">
            {filtered.slice(0, visible).map((row) => {
              const outcome = row[variant]!;
              return (
                <button
                  key={row.sample.key}
                  className="hover:bg-muted block w-full p-3 text-left text-sm"
                  onClick={() => {
                    setSelected(row.sample.key);
                    setSpanVisible(200);
                  }}
                >
                  <span className="font-medium">
                    {row.sample.file} · 行 {row.sample.line}
                  </span>
                  <span className="text-muted-foreground ml-3 text-xs">
                    {outcome.status === "ok"
                      ? `TP ${outcome.tp.length} / FP ${outcome.fp.length} / FN ${outcome.fn.length}`
                      : `${statusName(outcome.status)} · ${outcome.error}`}
                  </span>
                  <span className="text-muted-foreground mt-1 block truncate font-mono text-xs">
                    {row.sample.text ?? "文本无效"}
                  </span>
                </button>
              );
            })}
            {!filtered.length && <p className="text-muted-foreground p-4 text-sm">当前筛选没有记录。</p>}
          </div>
          {filtered.length > visible && (
            <Button size="sm" variant="outline" onClick={() => setVisible((value) => value + 50)}>
              再显示 50 条
            </Button>
          )}
          {selectedRow && selectedOutcome && (
            <div className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium">
                  逐条复核 · {selectedRow.sample.file} / {selectedRow.sample.line}
                </h3>
                <Button
                  size="sm"
                  disabled={selectedRow.sample.text === null}
                  onClick={() =>
                    onInspect(
                      selectedRow.sample.text!,
                      variant === "baseline" ? report.request.baseline! : report.request.current,
                    )
                  }
                >
                  <ArrowRight className="size-3.5" />
                  带入单样本检查
                </Button>
              </div>
              <Textarea
                ref={sourceInput}
                aria-label="评测样本原文"
                readOnly
                className="min-h-28 font-mono text-xs"
                value={selectedRow.sample.text ?? ""}
              />
              {selectedOutcome.status !== "ok" ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    {statusName(selectedOutcome.status)}：{selectedOutcome.error}
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {(["fp", "fn"] as const).map((kind) => (
                    <div key={kind}>
                      <h4 className="mb-2 text-xs font-medium">
                        {kind === "fp" ? "FP · 多余预测" : "FN · 漏掉标注"}（{selectedOutcome[kind].length}）
                      </h4>
                      <div className="max-h-60 space-y-1 overflow-auto">
                        {selectedOutcome[kind].slice(0, spanVisible).map((span, index) => (
                          <Button
                            key={index}
                            size="sm"
                            variant="outline"
                            className="h-auto w-full justify-start py-2 text-left whitespace-normal"
                            onClick={() => locate(span)}
                          >
                            <span className="font-mono text-xs">
                              [{span.start}, {span.end}) {span.label ?? ""} ·{" "}
                              {JSON.stringify(selectedRow.sample.text?.slice(span.start, span.end))}
                            </span>
                          </Button>
                        ))}
                        {selectedOutcome[kind].length > spanVisible && (
                          <Button size="sm" variant="ghost" onClick={() => setSpanVisible((value) => value + 200)}>
                            再显示 200 项{kind.toUpperCase()}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
