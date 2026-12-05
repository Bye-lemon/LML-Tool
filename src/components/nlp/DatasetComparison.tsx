import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { HelpTooltip } from "@/components/ui/tooltip";
import { downloadBlob } from "@/lib/browser-download";
import { jsonDataset, type DatasetManifest, type useNlpDataset } from "@/lib/nlp-dataset";
import {
  DEFAULT_DATASET_COMPARISON,
  captureComparisonDataset,
  comparisonFailureCases,
  type ComparisonRecord,
  type ComparisonReference,
  type DatasetComparisonConfig,
  type DatasetComparisonReport,
  type RegressionPair,
} from "@/lib/nlp-dataset-compare";
import { runDatasetComparison } from "@/lib/nlp-dataset-compare-client";
import { useEmbeddingTask } from "@/lib/nlp-embedding-client";
import { useNlpResource } from "@/lib/nlp-resources";
import { Download, Play, Square } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmbeddingComparison } from "./EmbeddingComparison";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

// Keep successful evidence and its settings while visiting the single-sample inspector.
let retainedReport: DatasetComparisonReport | null = null;
let retainedConfig = { ...DEFAULT_DATASET_COMPARISON };
let retainedReviews: Record<string, Review> = {};
let retainedSemanticRuns: Record<string, unknown> = {};
const prettyJson = (value: unknown) => JSON.stringify(JSON.parse(jsonDataset(value)), null, 2);
const preview = (text: string | null, limit = 160) => {
  if (text === null) return "（文本缺失）";
  const characters: string[] = [];
  for (const character of text) {
    if (characters.length === limit) break;
    characters.push(character);
  }
  return characters.join("");
};
const ratio = (value: number | null) => (value === null ? "未算" : `${(value * 100).toFixed(1)}%`);
const statuses = { unchanged: "原文相同", changed: "字面变化", review: "复核候选", unscored: "未计算" };
type Review = "unreviewed" | "accepted" | "followup" | "issue";
type QueuedPair = { id: string; before: ComparisonRecord; after: ComparisonRecord };

function downloadJson(filename: string, contents: string) {
  downloadBlob(new Blob([contents], { type: "application/json;charset=utf-8" }), filename);
}

export function DatasetComparison({
  onReplay,
  prepared,
}: {
  onReplay: (left: string, right: string) => void;
  prepared: { a: ReturnType<typeof useNlpDataset>; b: ReturnType<typeof useNlpDataset> };
}) {
  const { a, b } = prepared;
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [config, setConfig] = useState<DatasetComparisonConfig>(() => retainedConfig);
  const [report, setReport] = useState<DatasetComparisonReport | null>(() => retainedReport);
  const [running, setRunning] = useState(false),
    [error, setError] = useState("");
  const [filter, setFilter] = useState("all"),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(0);
  const [inspected, setInspected] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [reviews, setReviews] = useState<Record<string, Review>>(() => retainedReviews);
  const [queue, setQueue] = useState<QueuedPair[]>([]),
    [queueIndex, setQueueIndex] = useState(0);
  const [semanticRuns, setSemanticRuns] = useState<Record<string, unknown>>(() => retainedSemanticRuns);
  const [duplicateLimit, setDuplicateLimit] = useState(30);
  const generation = useRef(0),
    controller = useRef<AbortController | null>(null);
  const invalidateTask = useCallback(() => {
    generation.current++;
    controller.current?.abort();
  }, []);
  const embedding = useEmbeddingTask();
  const signature = `${a.manifest.fingerprint}:${b.manifest.fingerprint}:${JSON.stringify(config)}`;
  const fresh =
    !!report &&
    (report.snapshot.a.manifest as DatasetManifest).fingerprint === a.manifest.fingerprint &&
    (report.snapshot.b.manifest as DatasetManifest).fingerprint === b.manifest.fingerprint &&
    JSON.stringify(report.config) === JSON.stringify(config);
  useEffect(() => {
    retainedConfig = config;
  }, [config]);
  useEffect(() => {
    retainedReport = report;
  }, [report]);
  useEffect(() => {
    retainedReviews = reviews;
  }, [reviews]);
  useEffect(() => {
    retainedSemanticRuns = semanticRuns;
  }, [semanticRuns]);
  const [previousSignature, setPreviousSignature] = useState(signature);
  if (previousSignature !== signature) {
    setPreviousSignature(signature);
    setRunning(false);
    setSelected(new Set());
    setQueue([]);
    setError("");
  }
  useEffect(() => {
    invalidateTask();
    return invalidateTask;
  }, [signature, invalidateTask]);
  const [previousFilter, setPreviousFilter] = useState({ filter, search, report });
  if (previousFilter.filter !== filter || previousFilter.search !== search || previousFilter.report !== report) {
    setPreviousFilter({ filter, search, report });
    setPage(0);
  }
  const activePair = queue[queueIndex];
  const [capturedResult, setCapturedResult] = useState<{ id: string; result: typeof embedding.result } | null>(null);
  if (
    activePair &&
    embedding.status === "done" &&
    embedding.result &&
    embedding.input?.left === activePair.before.text &&
    embedding.input.right === activePair.after.text &&
    embedding.input.config.units === "document" &&
    embedding.result.config.units === "document" &&
    JSON.stringify(embedding.input.config) === JSON.stringify(embedding.result.config) &&
    (capturedResult?.id !== activePair.id || capturedResult.result !== embedding.result)
  ) {
    setCapturedResult({ id: activePair.id, result: embedding.result });
    setSemanticRuns((previous) => ({
      ...previous,
      [activePair.id]: { pair: activePair, input: embedding.input, result: embedding.result },
    }));
  }
  const getReport = useCallback(
    () =>
      report
        ? prettyJson({
            ...report,
            manualReviews: reviews,
            semanticRuns,
            snapshotStatus: fresh ? "current" : "historical",
          })
        : "",
    [report, reviews, semanticRuns, fresh],
  );
  const getFailures = useCallback(() => {
    if (!report) return "";
    const cases = comparisonFailureCases(report);
    const manualIssues = report.pairs
      .filter((pair) => reviews[pair.id] === "issue")
      .map((pair) => ({
        ...pair,
        before: report.snapshot.a.records.find((record) => record.key === pair.beforeKey),
        after: report.snapshot.b.records.find((record) => record.key === pair.afterKey),
      }));
    return prettyJson({
      ...cases,
      manualReviews: reviews,
      manualIssues,
      semanticRuns,
      snapshotStatus: fresh ? "current" : "historical",
    });
  }, [report, reviews, semanticRuns, fresh]);
  useNlpResource({
    source: "数据集对比实验报告",
    kind: "json",
    filename: "dataset-comparison.json",
    getText: getReport,
    enabled: !!report,
    description: fresh ? "实际输入快照、ID 配对、距离、重复候选及人工复核" : "历史实验快照；当前数据或参数已变化",
  });
  useNlpResource({
    source: "数据集回归复核与失败案例",
    kind: "json",
    filename: "dataset-review-cases.json",
    getText: getFailures,
    enabled: !!report,
    description: "可回放原文、自动复核线索与人工确认问题；不是语义正确性的自动判定",
  });
  const setOption = <K extends keyof DatasetComparisonConfig>(key: K, value: DatasetComparisonConfig[K]) =>
    setConfig((previous) => ({ ...previous, [key]: value }));
  async function run() {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const current = ++generation.current;
    setRunning(true);
    setError("");
    try {
      const result = await runDatasetComparison(
        { a: captureComparisonDataset(a), b: captureComparisonDataset(b), config },
        abort.signal,
      );
      if (current !== generation.current || abort.signal.aborted) return;
      setReport(result);
      setInspected(null);
      setSelected(new Set());
      setReviews({});
      setQueue([]);
      setSemanticRuns({});
      setDuplicateLimit(30);
    } catch (cause) {
      if (current === generation.current && !abort.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === generation.current) setRunning(false);
    }
  }
  const find = (ref: ComparisonReference) =>
    report?.snapshot[ref.side].records.find((record) => record.key === ref.key);
  const pairRecords = (pair: RegressionPair): QueuedPair | null => {
    const before = report?.snapshot.a.records.find((record) => record.key === pair.beforeKey),
      after = report?.snapshot.b.records.find((record) => record.key === pair.afterKey);
    return before && after ? { id: pair.id, before, after } : null;
  };
  const replay = (before: ComparisonRecord | undefined, after: ComparisonRecord | undefined) => {
    if (!before || !after || before.text === null || after.text === null) {
      setError("缺失文本无法回放，请在快照中检查原始字段。");
      return;
    }
    if (
      [before.text, after.text].some((text) => text.length > 64000 || new TextEncoder().encode(text).length > 65536)
    ) {
      setError("该对超出单样本 64 KiB 输入范围，未截取原文；请导出快照后明确缩小文本。");
      return;
    }
    onReplay(before.text, after.text);
  };
  const toggle = (id: string) => {
    if (!selected.has(id) && selected.size >= 32) {
      setError("语义复核队列最多 32 对，请先取消部分选择；当前选择未改变。");
      return;
    }
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const openQueue = () => {
    if (!report || !selected.size) return;
    const chosen = report.pairs.filter((pair) => selected.has(pair.id)).map(pairRecords);
    if (
      chosen.length > 32 ||
      chosen.some(
        (pair) =>
          !pair || pair.before.error || pair.after.error || !pair.before.text?.trim() || !pair.after.text?.trim(),
      )
    ) {
      setError("队列需要 1–32 对有效且非空的原始文本，请取消缺失或异常记录；未自动过滤或截取。");
      return;
    }
    if (
      chosen.some((pair) =>
        [pair!.before.text!, pair!.after.text!].some((text) => new TextEncoder().encode(text).length > 65536),
      )
    ) {
      setError("选中记录超过语义模型每侧 64 KiB 输入上限；请明确缩小输入，不会自动截取。");
      return;
    }
    setQueue(chosen as QueuedPair[]);
    setQueueIndex(0);
    setError("");
  };
  const sourceLabels = useMemo(
    () => new Map((report?.snapshot.a.records ?? []).map((row) => [row.key, `${row.file}:${row.line}`])),
    [report],
  );
  const visiblePairs = useMemo(
    () =>
      (report?.pairs ?? []).filter(
        (pair) =>
          (filter === "all" || pair.status === filter) &&
          (sourceLabels.get(pair.beforeKey) ?? pair.id).toLowerCase().includes(search.toLowerCase()),
      ),
    [report, filter, search, sourceLabels],
  );
  const inspectedPair = report?.pairs.find((pair) => pair.id === inspected),
    inspectedRecords = inspectedPair ? pairRecords(inspectedPair) : null;
  const selectClass = "bg-background block h-9 w-full rounded-md border px-2 text-xs";
  return (
    <div className="space-y-4" aria-label="数据集对比工作区">
      <section className="bg-card space-y-4 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">回归与重复检查配置</h2>
            <HelpTooltip label="对齐与相似度口径">
              按源文件行号逐行配对，缺失值不会使后续记录错位。 数字与否定提示词仅产生复核线索；编辑距离与 Jaccard
              均不衡量语义正确性。预处理影响距离和重复判断，原始输入仍完整保留。
              {config.checkJson &&
                " JSON 检查直接解析原文，仅验证语法与顶层类型；有效变无效或有效类型变化会列入复核，不进行 schema 校验。"}
            </HelpTooltip>
          </div>
          <div className="flex gap-2">
            {running && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  generation.current++;
                  controller.current?.abort();
                  setRunning(false);
                  setError("已取消后台数据集分析。");
                }}
              >
                <Square className="size-3.5" />
                取消分析
              </Button>
            )}
            <Button
              size="sm"
              disabled={running || a.busy || b.busy || (!a.records.length && !b.records.length)}
              onClick={() => void run()}
            >
              <Play className="size-4" />
              运行数据集对比
            </Button>
          </div>
        </div>
        <div className="responsive-fields">
          <label className="space-y-2 text-xs">
            Unicode 规范化
            <NativeSelect
              aria-label="数据集规范化"
              className={selectClass}
              value={config.normalization}
              onChange={(event) =>
                setOption("normalization", event.target.value as DatasetComparisonConfig["normalization"])
              }
            >
              <NativeSelectOption value="none">保持原文</NativeSelectOption>
              <NativeSelectOption>NFC</NativeSelectOption>
              <NativeSelectOption>NFKC</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="space-y-2 text-xs">
            编辑比例复核阈值
            <Input
              aria-label="编辑比例复核阈值"
              className={selectClass}
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={config.editThreshold}
              onChange={(event) => setOption("editThreshold", Number(event.target.value))}
            />
          </label>
          <label className="space-y-2 text-xs">
            重复检查范围
            <NativeSelect
              aria-label="重复检查范围"
              className={selectClass}
              value={config.duplicateScope}
              onChange={(event) =>
                setOption("duplicateScope", event.target.value as DatasetComparisonConfig["duplicateScope"])
              }
            >
              <NativeSelectOption value="cross">跨集合 A × B</NativeSelectOption>
              <NativeSelectOption value="within-a">同集合 A 内部</NativeSelectOption>
              <NativeSelectOption value="within-b">同集合 B 内部</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="space-y-2 text-xs">
            近重复特征单位
            <NativeSelect
              aria-label="近重复特征单位"
              className={selectClass}
              value={config.featureUnit}
              onChange={(event) =>
                setOption("featureUnit", event.target.value as DatasetComparisonConfig["featureUnit"])
              }
            >
              <NativeSelectOption value="codepoint">Unicode 码点</NativeSelectOption>
              <NativeSelectOption value="whitespace-word">按空白切词</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="space-y-2 text-xs">
            n-gram
            <Input
              aria-label="近重复 n-gram"
              className={selectClass}
              type="number"
              min={1}
              max={5}
              value={config.ngram}
              onChange={(event) => setOption("ngram", Number(event.target.value))}
            />
          </label>
          <label className="space-y-2 text-xs">
            Jaccard 候选阈值
            <Input
              aria-label="Jaccard 候选阈值"
              className={selectClass}
              type="number"
              min={0.01}
              max={1}
              step={0.05}
              value={config.jaccardThreshold}
              onChange={(event) => setOption("jaccardThreshold", Number(event.target.value))}
            />
          </label>
          <label className="space-y-2 text-xs">
            最多扫描记录对
            <Input
              aria-label="最多扫描记录对"
              className={selectClass}
              type="number"
              min={1}
              max={100000}
              step={1000}
              value={config.pairBudget}
              onChange={(event) => setOption("pairBudget", Number(event.target.value))}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex items-center gap-2">
            <Checkbox checked={config.lowercase} onCheckedChange={(event) => setOption("lowercase", event === true)} />
            比较前转小写
          </label>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={config.collapseWhitespace}
              onCheckedChange={(event) => setOption("collapseWhitespace", event === true)}
            />
            去首尾并折叠空白
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={config.sameGroup} onCheckedChange={(event) => setOption("sameGroup", event === true)} />
            近重复限定同分组（空分组排除）
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={config.checkJson} onCheckedChange={(event) => setOption("checkJson", event === true)} />
            检查 JSON 有效性
          </label>
        </div>

        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer">计算范围与未计算条件</summary>
          <p className="mt-2 leading-relaxed">
            仅处理导入后实际采样的记录；每侧最多 5,000 条，总文本不超过 4,000,000 UTF-16 单元。单条 ≤8,192
            码点，编辑矩阵每对 ≤2,000,000 格、总计 ≤20,000,000 格，超出列为未计算。近重复按分组和输入顺序扫描，最多
            100,000 对，保留首 1,000 个通过阈值的候选；字符数或词数小于 n 的文本没有近重复特征。Worker 8 秒计算预算、9
            秒强制终止。范围外不保证召回，不自动删除数据。
          </p>
        </details>
      </section>
      {running && (
        <p role="status" className="text-muted-foreground text-sm">
          正在执行 ID 回归与重复候选验证… 修改数据或配置会取消当前分析。
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {report && (
        <>
          {!fresh && (
            <Alert>
              <AlertDescription>
                当前展示历史实验快照：输入、字段、采样或比较配置已变化。回放和导出继续使用该次实际输入，请重新运行以更新结果。
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">数据集实验结果</h2>
              <p className="text-muted-foreground mt-1 text-xs">
                {report.createdAt} · {report.elapsedMs.toFixed(1)} ms · {fresh ? "当前输入" : "历史快照"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => downloadJson("dataset-comparison.json", getReport())}>
                <Download className="size-4" />
                导出完整实验
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => downloadJson("dataset-review-cases.json", getFailures())}
              >
                导出复核与失败案例
              </Button>
            </div>
          </div>
          <div className="responsive-metrics">
            {[
              ["逐行配对", report.pairs.length],
              ["复核候选", report.pairs.filter((pair) => pair.status === "review").length],
              ["距离未计算", report.pairs.filter((pair) => pair.status === "unscored").length],
            ].map(([label, value]) => (
              <div key={label} className="bg-card rounded-lg border p-3">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-2 font-mono text-xl">{value}</p>
              </div>
            ))}
          </div>
          <IdIssues report={report} />
          <section className="bg-card space-y-4 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">逐行对比 · 逐条复核</h3>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={!selected.size} onClick={openQueue}>
                  逐对语义复核（{selected.size}/32）
                </Button>
                <Button size="sm" variant="ghost" disabled={!selected.size} onClick={() => setSelected(new Set())}>
                  清除选择
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <NativeSelect
                aria-label="回归状态筛选"
                className="bg-background rounded-md border px-2 py-1.5 text-xs"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              >
                <NativeSelectOption value="all">全部配对</NativeSelectOption>
                {Object.entries(statuses).map(([key, label]) => (
                  <NativeSelectOption key={key} value={key}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Input
                aria-label="搜索来源行"
                className="bg-background rounded-md border px-3 py-1.5 text-xs"
                placeholder="搜索来源行"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <span className="text-muted-foreground self-center text-xs">{visiblePairs.length} 对 · 每页 50 条</span>
            </div>
            <DataGridScrollRegion
              label="逐行配对结果，可横向滚动"
              axis="horizontal"
              focusable={visiblePairs.length > 0}
              className="rounded-md border"
            >
              <DataGridRecords
                unwrapped
                aria-label="逐行配对复核结果"
                className="w-full text-left text-xs"
                records={visiblePairs.slice(page * 50, page * 50 + 50).map((pair, __gridIndex) => {
                  return {
                    id: String(pair.id),
                    cells: [
                      <DataGridHead
                        scope="row"
                        className="h-auto max-w-48 p-2 text-left align-top font-normal break-all"
                      >
                        <label className="flex items-center gap-2">
                          <Checkbox
                            aria-label={`选择配对 ${pair.id}`}
                            checked={selected.has(pair.id)}
                            onCheckedChange={() => toggle(pair.id)}
                          />
                          <span className="font-mono">{sourceLabels.get(pair.beforeKey) ?? pair.id}</span>
                        </label>
                      </DataGridHead>,
                      <DataGridCell className="max-w-80 p-2">
                        <span>{statuses[pair.status]}</span>
                        <p className="text-muted-foreground mt-1">
                          {pair.reasons.join(" · ") ||
                            (pair.normalizedEqual && !pair.rawEqual ? "预处理后相同" : "无自动复核提示")}
                        </p>
                        {pair.json && (
                          <p className="text-muted-foreground mt-1" title={pair.json.after.error ?? undefined}>
                            JSON A：{pair.json.before.valid ? `有效 ${pair.json.before.topLevelType}` : "无效"} → B：
                            {pair.json.after.valid ? `有效 ${pair.json.after.topLevelType}` : "无效"}
                          </p>
                        )}
                      </DataGridCell>,
                      <DataGridCell className="p-2 font-mono">{pair.distance ?? "未算"}</DataGridCell>,
                      <DataGridCell className="p-2 font-mono">{ratio(pair.distanceRatio)}</DataGridCell>,
                      <DataGridCell className="p-2">
                        <NativeSelect
                          aria-label={`复核结论 ${pair.id}`}
                          className="bg-background rounded border p-1.5"
                          value={reviews[pair.id] ?? "unreviewed"}
                          onChange={(event) =>
                            setReviews((previous) => ({ ...previous, [pair.id]: event.target.value as Review }))
                          }
                        >
                          <NativeSelectOption value="unreviewed">未复核</NativeSelectOption>
                          <NativeSelectOption value="accepted">可接受</NativeSelectOption>
                          <NativeSelectOption value="followup">需跟进</NativeSelectOption>
                          <NativeSelectOption value="issue">确认问题</NativeSelectOption>
                        </NativeSelect>
                      </DataGridCell>,
                      <DataGridCell className="p-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`检查配对 ${pair.id}`}
                          onClick={() => setInspected(pair.id)}
                        >
                          检查
                        </Button>
                      </DataGridCell>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => (
                      <DataGridRow className="border-b last:border-b-0">{__gridCells}</DataGridRow>
                    ),
                  };
                })}
                header={
                  <>
                    <DataGridHeader>
                      <DataGridRow>
                        {["选择 / 来源行", "状态 / 线索", "编辑距离", "编辑比例", "人工复核", "查看"].map((label) => (
                          <DataGridHead key={label} scope="col" className="border-b p-2 font-medium whitespace-nowrap">
                            {label}
                          </DataGridHead>
                        ))}
                      </DataGridRow>
                    </DataGridHeader>
                  </>
                }
              />
            </DataGridScrollRegion>
            {!report.pairs.length && (
              <p className="text-muted-foreground text-sm">
                没有可唯一配对的 ID；请在两侧指定 ID 字段。仍可查看重复候选与新增、缺失记录。
              </p>
            )}
            {visiblePairs.length > 50 && (
              <div className="flex items-center justify-end gap-2">
                <Button
                  ref={previousRef}
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={(e) => navigate("previous", e.currentTarget, () => setPage((value) => value - 1))}
                >
                  上一页
                </Button>
                <span className="text-xs">
                  {page + 1} / {Math.ceil(visiblePairs.length / 50)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(page + 1) * 50 >= visiblePairs.length}
                  ref={nextRef}
                  onClick={(e) => navigate("next", e.currentTarget, () => setPage((value) => value + 1))}
                >
                  下一页
                </Button>
              </div>
            )}
            {inspectedPair && inspectedRecords && (
              <div className="space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-medium">记录 {inspectedPair.id} · 实际输入</h4>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => replay(inspectedRecords.before, inspectedRecords.after)}
                  >
                    回放到单样本 A/B
                  </Button>
                </div>
                <div className="responsive-cards">
                  {(["before", "after"] as const).map((side) => (
                    <div key={side} className="min-w-0">
                      <p className="text-muted-foreground mb-2 text-xs">
                        {side === "before" ? "A" : "B"} · {inspectedRecords[side].file}:{inspectedRecords[side].line}
                      </p>
                      <pre className="bg-muted/30 max-h-64 overflow-auto rounded border p-3 text-xs whitespace-pre-wrap">
                        {preview(inspectedRecords[side].text, 2000)}
                      </pre>
                    </div>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">
                  原文预览每侧前 2,000 码点；回放与 JSON 使用完整记录。数字：{JSON.stringify(inspectedPair.numbers)}
                  ；否定提示词：{JSON.stringify(inspectedPair.negations)}。{inspectedPair.error}
                  {inspectedPair.json && ` JSON 解析：${JSON.stringify(inspectedPair.json)}`}
                </p>
              </div>
            )}
          </section>
          {activePair && (
            <section className="space-y-4 rounded-xl border p-4" aria-label="逐对语义复核队列">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  <h3 className="text-sm font-semibold">
                    语义复核队列 · {queueIndex + 1} / {queue.length}
                  </h3>
                  <HelpTooltip label="语义复核范围">
                    每次手动计算一对完整记录，保留记录内换行，不拼接或截取文本。模型、前缀与比较单位在下方选择；只有整段模式下原文与任务配置吻合的已完成结果，才会连同实际模型配置附入数据集实验
                    JSON。
                  </HelpTooltip>
                </div>
                <NativeSelect
                  aria-label="语义复核当前配对"
                  className="bg-background max-w-72 rounded border px-2 py-1.5 text-xs"
                  value={queueIndex}
                  onChange={(event) => setQueueIndex(Number(event.target.value))}
                >
                  {queue.map((pair, index) => (
                    <NativeSelectOption key={pair.id} value={index}>
                      {pair.id}
                      {semanticRuns[pair.id] ? " · 已计算" : ""}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              {embedding.status === "done" &&
                embedding.input?.left === activePair.before.text &&
                embedding.input.right === activePair.after.text &&
                embedding.input.config.units !== "document" && (
                  <Alert>
                    <AlertDescription>
                      当前为逐行结果，未记入逐对语义报告。请切换“整段文本”比较单位并重新运行，以保存这对完整记录的语义复核。
                    </AlertDescription>
                  </Alert>
                )}
              <EmbeddingComparison left={activePair.before.text!} right={activePair.after.text!} />
            </section>
          )}
          <section className="bg-card space-y-4 rounded-xl border p-4">
            <h3 className="text-sm font-semibold">精确重复与近重复候选</h3>
            <p className="text-muted-foreground text-xs leading-relaxed">
              实际范围：{{ "within-a": "A 内部", "within-b": "B 内部", cross: "A × B" }[report.config.duplicateScope]}，
              {report.config.sameGroup ? "近重复限定同非空分组" : "不按分组限制"}；在本次预处理后判断相同。近重复使用{" "}
              {report.config.ngram}-gram {report.config.featureUnit === "codepoint" ? "码点" : "空白词"} 集合，Jaccard ≥{" "}
              {report.config.jaccardThreshold}。
            </p>
            <div className="responsive-metrics">
              {[
                ["相同文本组", report.exactDuplicates.length],
                [
                  "已扫描 / 潜在记录对",
                  `${report.scope.visitedPairs.toLocaleString()} / ${report.scope.potentialPairs.toLocaleString()}`,
                ],
                ["实际 Jaccard 计算", report.scope.scoredPairs.toLocaleString()],
                ["通过阈值候选", report.scope.candidateCount],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border p-3">
                  <p className="text-muted-foreground text-xs">{label}</p>
                  <p className="mt-2 font-mono text-lg">{value}</p>
                </div>
              ))}
            </div>
            {(!report.scope.scanComplete || report.scope.candidatesOmitted > 0) && (
              <Alert>
                <AlertDescription>
                  范围未覆盖完整：扫描预算尚余 {report.scope.potentialPairs - report.scope.visitedPairs} 对未检查；另有{" "}
                  {report.scope.candidatesOmitted}{" "}
                  个通过阈值的候选超出保留上限。结果不保证全部召回或全局排名，未自动删除任何记录。
                </AlertDescription>
              </Alert>
            )}
            <p className="text-muted-foreground text-xs">
              跳过已归入相同文本的记录对 {report.scope.skippedExact}；特征集合大小上界不足{" "}
              {report.scope.skippedSizeBound}；异常或超长记录 {report.scope.duplicateExcluded.length}{" "}
              条不参加重复检查；另有 {report.scope.nearExcluded.length} 条因空分组或单位数不足 n 未进入近重复扫描。
            </p>
            <details>
              <summary className="cursor-pointer text-sm">相同文本组（{report.exactDuplicates.length}）</summary>
              <div className="mt-3 space-y-3">
                {report.exactDuplicates.slice(0, duplicateLimit).map((group, index) => (
                  <div key={index} className="rounded-lg border p-3">
                    <pre className="mb-2 text-xs whitespace-pre-wrap">{preview(group.text) || "（空文本）"}</pre>
                    <p className="text-muted-foreground text-xs">
                      {group.records.length} 条 ·{" "}
                      {group.records
                        .slice(0, 8)
                        .map((ref) => `${ref.side.toUpperCase()}:${ref.file}:${ref.line}`)
                        .join(" · ")}
                      {group.records.length > 8 ? " · 完整列表在 JSON" : ""}
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const left = group.records[0],
                          right = group.records.find((ref) => ref.side !== left.side) ?? group.records[1];
                        replay(find(left), find(right));
                      }}
                    >
                      回放此组代表记录
                    </Button>
                  </div>
                ))}
              </div>
            </details>
            <DataGridScrollRegion
              label="近重复候选结果，可横向滚动"
              axis="horizontal"
              focusable={report.nearDuplicates.length > 0}
              className="rounded-md border"
            >
              <DataGridRecords
                unwrapped
                aria-label="近重复候选结果"
                className="w-full text-left text-xs"
                records={report.nearDuplicates.slice(0, duplicateLimit).map((candidate, index) => {
                  return {
                    id: String(index),
                    cells: [
                      <DataGridHead scope="row" className="h-auto p-2 text-left align-top font-normal break-all">
                        {candidate.left.side.toUpperCase()}:{candidate.left.file}:{candidate.left.line}
                        <br />
                        {candidate.right.side.toUpperCase()}:{candidate.right.file}:{candidate.right.line}
                      </DataGridHead>,
                      <DataGridCell className="p-2 font-mono">
                        {ratio(candidate.jaccard)}
                        <p className="text-muted-foreground">
                          {candidate.intersection}/{candidate.union}
                        </p>
                      </DataGridCell>,
                      <DataGridCell className="max-w-96 p-2 font-mono break-all">
                        {candidate.sharedGrams.map((gram) => JSON.stringify(gram)).join(" · ")}
                      </DataGridCell>,
                      <DataGridCell className="p-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => replay(find(candidate.left), find(candidate.right))}
                        >
                          回放候选
                        </Button>
                      </DataGridCell>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => (
                      <DataGridRow className="border-b">{__gridCells}</DataGridRow>
                    ),
                  };
                })}
                header={
                  <>
                    <DataGridHeader>
                      <DataGridRow>
                        {["候选记录", "Jaccard", "共同 n-gram 证据", "回放"].map((label) => (
                          <DataGridHead key={label} scope="col" className="border-b p-2 font-medium">
                            {label}
                          </DataGridHead>
                        ))}
                      </DataGridRow>
                    </DataGridHeader>
                  </>
                }
              />
            </DataGridScrollRegion>
            {!report.nearDuplicates.length && (
              <p className="text-muted-foreground text-xs">
                在已检查范围与当前阈值下没有近重复候选；这不证明数据集中不存在近重复。
              </p>
            )}
            {Math.max(report.exactDuplicates.length, report.nearDuplicates.length) > duplicateLimit && (
              <Button size="sm" variant="outline" onClick={() => setDuplicateLimit((value) => value + 30)}>
                再显示 30 条
              </Button>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function IdIssues({ report }: { report: DatasetComparisonReport }) {
  const entries = [
    ...report.idIssues.duplicateIds.map((item) => ({
      kind: "重复 ID",
      location: item.side.toUpperCase(),
      value: item.id,
      detail: `${item.keys.length} 条，全部保留且不自动配对`,
    })),
    ...report.idIssues.missingIds.map((item) => ({
      kind: "未提供 ID",
      location: `${item.side.toUpperCase()}:${item.file}:${item.line}`,
      value: "—",
      detail: "不参加 ID 回归；可参与重复检查",
    })),
    ...report.idIssues.removed.map((item) => ({
      kind: "B 缺失",
      location: `A:${item.file}:${item.line}`,
      value: item.id,
      detail: "此 ID 仅见于 A",
    })),
    ...report.idIssues.added.map((item) => ({
      kind: "B 新增",
      location: `B:${item.file}:${item.line}`,
      value: item.id,
      detail: "此 ID 仅见于 B",
    })),
  ];
  if (!entries.length) return null;
  return (
    <details className="bg-card rounded-xl border p-4">
      <summary className="cursor-pointer text-sm font-medium">ID 完整性明细（{entries.length}）</summary>
      <p className="text-muted-foreground my-3 text-xs">
        新增/缺失按采样后 ID 集合判断，不表示原始文件全量变化。重复 ID 与一侧独有情况可能同时发生。显示前 100
        项，完整记录保留在报告。
      </p>
      <DataGridScrollRegion label="ID 完整性明细，可键盘滚动" className="max-h-72">
        <DataGridRecords
          unwrapped
          aria-label="ID 完整性明细"
          className="w-full text-left text-xs"
          records={entries.slice(0, 100).map((entry, index) => {
            return {
              id: String(index),
              cells: [
                <DataGridCell className="p-2">{entry.kind}</DataGridCell>,
                <DataGridHead scope="row" className="h-auto p-2 font-normal break-all">
                  {entry.location}
                </DataGridHead>,
                <DataGridCell className="p-2 font-mono break-all">{entry.value}</DataGridCell>,
                <DataGridCell className="p-2">{entry.detail}</DataGridCell>,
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
                  {["问题", "来源位置", "ID", "说明"].map((label) => (
                    <DataGridHead key={label} scope="col" className="p-2">
                      {label}
                    </DataGridHead>
                  ))}
                </DataGridRow>
              </DataGridHeader>
            </>
          }
        />
      </DataGridScrollRegion>
    </details>
  );
}
