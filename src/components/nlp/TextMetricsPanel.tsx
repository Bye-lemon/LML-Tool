import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { StaggerList } from "@/components/layout/motion";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  DataGridColumns,
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { downloadBlob } from "@/lib/browser-download";
import { useNlpResource } from "@/lib/nlp-resources";
import {
  DEFAULT_METRIC_OPTIONS,
  type MetricMode,
  type TextMetricOptions,
  type TextMetricReport,
} from "@/lib/nlp-text-metrics";
import { runTextMetrics } from "@/lib/nlp-text-metrics-client";
import { Download, Play, Square } from "@/components/ui/fluent-icons";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded feature table needs a keyboard scroll target. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";

const metricNumber = (value: number | null | undefined, digits = 4) =>
  value == null ? "未定义" : value.toLocaleString("en-US", { maximumFractionDigits: digits });
const metricPercent = (value: number | null | undefined) => (value == null ? "未定义" : `${(value * 100).toFixed(2)}%`);
const unitNames = { codepoint: "Unicode 码点", grapheme: "字素簇", word: "词" };

export function TextMetricsPanel({ before, after, mode }: { before: string; after: string; mode: MetricMode }) {
  const [options, setOptions] = useState<TextMetricOptions>({ ...DEFAULT_METRIC_OPTIONS });
  const [report, setReport] = useState<TextMetricReport | null>(null);
  const [snapshot, setSnapshot] = useState<{ report: TextMetricReport; computedAt: string } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [featureSort, setFeatureSort] = useState<"delta" | "contribution" | "frequency">("delta");
  const [visible, setVisible] = useState(50);
  const snapshotFresh =
    snapshot?.report.input.before.source === before &&
    snapshot.report.input.after.source === after &&
    snapshot.report.mode === mode &&
    JSON.stringify(snapshot.report.parameters) === JSON.stringify(options);
  const getMetricsJson = useCallback(
    () =>
      snapshot
        ? JSON.stringify(
            {
              ...snapshot.report,
              snapshot: { computedAt: snapshot.computedAt, status: snapshotFresh ? "current" : "historical" },
            },
            null,
            2,
          )
        : "",
    [snapshot, snapshotFresh],
  );
  useNlpResource({
    source: `${snapshot?.report.mode === "distribution" ? "分布表征" : "距离度量"}实验结果`,
    kind: "json",
    filename: `text-${snapshot?.report.mode ?? mode}-report.json`,
    description: snapshotFresh
      ? "已完成实验的实际序列、完整方法、参数与指标快照"
      : "历史实验快照（输入、方法或参数已变化）；JSON 中保留实际计算时的原文与参数",
    getText: getMetricsJson,
    enabled: Boolean(snapshot),
  });
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const invalidateTask = useCallback(() => {
    generation.current++;
    controller.current?.abort();
  }, []);
  const setOption = <K extends keyof TextMetricOptions>(key: K, value: TextMetricOptions[K]) =>
    setOptions((previous) => ({ ...previous, [key]: value }));
  const [previousInput, setPreviousInput] = useState({ before, after, options, mode });
  if (
    previousInput.before !== before ||
    previousInput.after !== after ||
    previousInput.options !== options ||
    previousInput.mode !== mode
  ) {
    setPreviousInput({ before, after, options, mode });
    setReport(null);
    setRunning(false);
    setError("");
    setStatus("");
    setVisible(50);
  }
  useEffect(() => {
    invalidateTask();
    return invalidateTask;
  }, [before, after, options, mode, invalidateTask]);
  const run = async () => {
    controller.current?.abort();
    const current = ++generation.current;
    const abort = new AbortController();
    controller.current = abort;
    setRunning(true);
    setError("");
    setStatus("");
    setReport(null);
    try {
      const result = await runTextMetrics({ mode, before, after, options }, abort.signal);
      if (current === generation.current && !abort.signal.aborted) {
        setReport(result);
        setSnapshot({ report: result, computedAt: new Date().toISOString() });
      }
    } catch (cause) {
      if (current === generation.current && !abort.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === generation.current) setRunning(false);
    }
  };
  const cancel = () => {
    generation.current++;
    controller.current?.abort();
    setRunning(false);
    setStatus("计算已取消，后台任务已终止。");
  };
  const exportReport = () => {
    if (!report) return;
    downloadBlob(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json;charset=utf-8" }),
      `text-${mode}-report.json`,
    );
  };
  const features = useMemo(() => {
    const items = [...(report?.distribution?.features ?? [])];
    if (featureSort === "contribution") items.sort((a, b) => (b.jsContribution ?? 0) - (a.jsContribution ?? 0));
    if (featureSort === "frequency") items.sort((a, b) => b.beforeCount + b.afterCount - a.beforeCount - a.afterCount);
    return items;
  }, [report, featureSort]);
  const distances = report?.distances,
    distribution = report?.distribution;
  const controlClass = "bg-background block h-9 w-full rounded-md border px-2 text-xs";
  return (
    <Card as="section" className="mt-4 space-y-4 p-4" aria-busy={running}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-1">
          <h2 className="text-sm font-semibold">{mode === "distance" ? "序列距离与编辑代价" : "离散分布与词汇覆盖"}</h2>
          <HelpTooltip label="指标口径说明">
            {mode === "distance"
              ? "计算最少编辑次数、最长公共子序列及短序列匹配分数。所有距离按所选序列单位计算，归一化分数便于比较不同长度。"
              : "将序列转换成连续 n-gram 计数，比较频次、概率分布和出现过的特征集合。cosine 衡量词频结构，不是语义相似度。"}
          </HelpTooltip>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void run()} disabled={running}>
            <Play className="size-4" />
            {mode === "distance" ? "计算距离" : "分析分布"}
          </Button>
          {running && (
            <Button size="sm" variant="outline" onClick={cancel}>
              <Square className="size-3.5" />
              取消计算
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={!report || running} onClick={exportReport}>
            <Download className="size-4" />
            导出指标 JSON
          </Button>
        </div>
      </div>
      <div className="responsive-fields">
        <label className="space-y-2 text-xs">
          序列单位
          <NativeSelect
            className={controlClass}
            aria-label="指标序列单位"
            value={options.unit}
            onChange={(event) => setOption("unit", event.target.value as TextMetricOptions["unit"])}
          >
            <NativeSelectOption value="codepoint">字符 · Unicode 码点</NativeSelectOption>
            <NativeSelectOption value="grapheme">字符 · 字素簇</NativeSelectOption>
            <NativeSelectOption value="word">词</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="space-y-2 text-xs">
          Unicode 规范化
          <NativeSelect
            className={controlClass}
            aria-label="指标 Unicode 规范化"
            value={options.normalization}
            onChange={(event) => setOption("normalization", event.target.value as TextMetricOptions["normalization"])}
          >
            {["none", "NFC", "NFD", "NFKC", "NFKD"].map((form) => (
              <NativeSelectOption key={form} value={form}>
                {form === "none" ? "保持原样" : form}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <label className="space-y-2 text-xs">
          空白处理
          <NativeSelect
            className={controlClass}
            aria-label="指标空白处理"
            value={options.whitespace}
            onChange={(event) => setOption("whitespace", event.target.value as TextMetricOptions["whitespace"])}
          >
            <NativeSelectOption value="preserve">保留空白</NativeSelectOption>
            <NativeSelectOption value="collapse">去首尾并折叠为一个空格</NativeSelectOption>
            <NativeSelectOption value="remove">移除所有空白</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="space-y-2 text-xs">
          大小写
          <NativeSelect
            className={controlClass}
            aria-label="指标大小写处理"
            value={String(options.lowercase)}
            onChange={(event) => setOption("lowercase", event.target.value === "true")}
          >
            <NativeSelectOption value="false">区分大小写</NativeSelectOption>
            <NativeSelectOption value="true">转小写（非完整 case folding）</NativeSelectOption>
          </NativeSelect>
        </label>
        {options.unit === "word" && (
          <>
            <label className="space-y-2 text-xs">
              词切分方法
              <NativeSelect
                className={controlClass}
                aria-label="指标词切分方法"
                value={options.wordTokenizer}
                onChange={(event) =>
                  setOption("wordTokenizer", event.target.value as TextMetricOptions["wordTokenizer"])
                }
              >
                <NativeSelectOption value="intl">Intl.Segmenter · 仅词项</NativeSelectOption>
                <NativeSelectOption value="whitespace">按空白分词 · 保留附着标点</NativeSelectOption>
              </NativeSelect>
            </label>
            {options.wordTokenizer === "intl" && (
              <label className="space-y-2 text-xs">
                分词语言
                <NativeSelect
                  className={controlClass}
                  aria-label="指标分词语言"
                  value={options.locale}
                  onChange={(event) => setOption("locale", event.target.value as TextMetricOptions["locale"])}
                >
                  <NativeSelectOption value="zh">中文 zh</NativeSelectOption>
                  <NativeSelectOption value="en">英文 en</NativeSelectOption>
                </NativeSelect>
              </label>
            )}
          </>
        )}
        {mode === "distribution" && (
          <label className="space-y-2 text-xs">
            连续 n-gram
            <NativeSelect
              className={controlClass}
              aria-label="分布 n-gram"
              value={options.ngram}
              onChange={(event) => setOption("ngram", Number(event.target.value))}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <NativeSelectOption key={n} value={n}>
                  {n}-gram
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
      </div>
      <div className="bg-muted/35 rounded-lg border px-3 py-2.5 text-xs leading-relaxed">
        <p>处理顺序：Unicode 规范化 → 转小写 → 空白处理 → 切分单位。设置只作用于指标，不修改输入或 Patch。</p>
        {options.unit === "word" && (
          <p className="text-muted-foreground mt-1">
            {options.wordTokenizer === "intl"
              ? "Intl 词模式仅保留 isWordLike 词项，标点和独立空白不进入序列；分词依赖运行时 ICU，报告包含实际单位数组以便复现。"
              : "按空白切分没有中文词法分析，连续中文文本可能只有一个单元；标点附着在词内。"}
          </p>
        )}
        <p className="text-muted-foreground mt-1">
          {mode === "distance"
            ? "后台计算上限：每侧 64 KiB、8,192 个单位，左右单位数乘积 ≤ 4,000,000；算法预算 2.5 秒，Worker 超过 3 秒强制终止。"
            : "每侧 64 KiB、32,768 个单位；n-gram 不添加边界标记或平滑。任一侧没有可用 n-gram 时，联合分布指标显示未定义。"}
        </p>
      </div>
      {running && (
        <p role="status" className="text-muted-foreground text-sm">
          正在后台计算{mode === "distance" ? "序列距离" : "分布特征"}… 修改输入或参数会取消当前任务。
        </p>
      )}
      {status && (
        <p role="status" className="text-muted-foreground text-xs">
          {status}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!report && !running && !error && (
        <p className="text-muted-foreground rounded-lg border border-dashed p-5 text-sm">
          设定单位与预处理后，点击“{mode === "distance" ? "计算距离" : "分析分布"}
          ”。报告记录精确输入、实际序列、完整参数与方法。
        </p>
      )}
      {report && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <h3 className="text-sm font-semibold">输入表征 · {unitNames[report.parameters.unit]}</h3>
            <span className="text-muted-foreground font-mono text-xs">{report.elapsedMs.toFixed(1)} ms</span>
          </div>
          <DataGridScrollRegion label="输入表征统计，可横向滚动" axis="horizontal">
            <DataGridRecords
              unwrapped
              aria-label="输入表征统计"
              className="w-full text-left text-xs"
              records={(["before", "after"] as const).map((side, __gridIndex) => {
                return {
                  id: String(side),
                  cells: [
                    <DataGridHead scope="row" className="h-auto p-2 font-medium">
                      {side === "before" ? "文本 A" : "文本 B"}
                    </DataGridHead>,
                    <DataGridCell className="p-2 font-mono">{report.input[side].sourceCodepoints}</DataGridCell>,
                    <DataGridCell className="p-2 font-mono">{report.input[side].units.length}</DataGridCell>,
                    <DataGridCell className="p-2 font-mono">{report.input[side].uniqueUnits}</DataGridCell>,
                    <DataGridCell className="p-2 font-mono">
                      {metricPercent(report.input[side].typeTokenRatio)}
                    </DataGridCell>,
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => (
                    <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                  ),
                };
              })}
              header={
                <>
                  <DataGridColumns
                    className="text-muted-foreground"
                    headClassName="p-2 font-medium"
                    labels={["输入", "原文码点", "序列长度", "不同单位数", "Type / Token"]}
                  />
                </>
              }
            />
          </DataGridScrollRegion>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-xs font-medium">检查实际预处理序列</summary>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {(["before", "after"] as const).map((side) => (
                <div key={side} className="min-w-0">
                  <p className="mb-2 text-xs">
                    {side === "before" ? "文本 A" : "文本 B"} · 前 200 个单位 / 全部在报告中
                  </p>
                  <pre
                    aria-label={`文本 ${side === "before" ? "A" : "B"} 指标序列`}
                    className="bg-muted/40 max-h-40 overflow-auto rounded p-2 text-xs break-all whitespace-pre-wrap"
                  >
                    {JSON.stringify(report.input[side].units.slice(0, 200))}
                  </pre>
                </div>
              ))}
            </div>
          </details>
          {distances && (
            <>
              <StaggerList className="responsive-cards">
                {[
                  {
                    label: "Levenshtein",
                    value: String(distances.levenshtein),
                    detail: "单位代价的插入、删除、替换次数；越小越接近。",
                    similarity: distances.levenshteinSimilarity,
                    formula: "相似度 = 1 − d / max(n,m)；范围 [0,1]",
                  },
                  {
                    label: "Damerau–Levenshtein",
                    value: String(distances.damerauLevenshtein),
                    detail: "完整编辑距离，另允许相邻交换；同一子串可多次编辑，不是 OSA。",
                    similarity: distances.damerauSimilarity,
                    formula: "相似度 = 1 − d / max(n,m)；范围 [0,1]",
                  },
                  {
                    label: "LCS / Indel 距离",
                    value: String(distances.lcsIndelDistance),
                    detail: `最长公共子序列长度 ${distances.lcsLength}；只插入/删除的距离 = n+m−2×LCS。`,
                    similarity: distances.lcsSimilarity,
                    formula: "相似度 = 2×LCS / (n+m)；范围 [0,1]",
                  },
                  {
                    label: "Jaro–Winkler",
                    value: metricNumber(distances.jaroWinkler),
                    detail: `短序列匹配相似度；基础 Jaro = ${metricNumber(distances.jaro)}。偏好共同前缀，不表示语义一致。`,
                    similarity: distances.jaroWinkler,
                    formula: "范围 [0,1]；前缀≤4，权重0.1，仅Jaro>0.7时加分",
                  },
                ].map((metric) => (
                  <div key={metric.label} className="space-y-2 rounded-xl border p-4">
                    <h4 className="text-sm font-medium">{metric.label}</h4>
                    <p className="font-mono text-2xl font-semibold">{metric.value}</p>
                    <p className="text-muted-foreground min-h-10 text-xs leading-relaxed">{metric.detail}</p>
                    <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                      <div
                        className="bg-foreground/70 h-full rounded-full"
                        style={{ width: `${metric.similarity * 100}%` }}
                      />
                    </div>
                    <p className="text-xs">归一化相似度 {metricPercent(metric.similarity)}</p>
                    <p className="text-muted-foreground text-[11px]">{metric.formula}</p>
                  </div>
                ))}
              </StaggerList>
              <p className="text-muted-foreground text-xs">
                n、m 为处理后的左右序列长度。空序列与空序列的距离为 0、相似度为
                1。词粒度的单位代价不衡量词义，也不对插入、删除和替换进行任务权重校准。
              </p>
            </>
          )}
          {distribution && (
            <>
              <StaggerList className="responsive-fields">
                {[
                  {
                    label: "Jensen–Shannon divergence",
                    value: distribution.jensenShannonDivergence,
                    detail: "log₂ 概率散度 [0,1]，越小分布越接近；非开方距离。",
                  },
                  {
                    label: "频次向量 cosine",
                    value: distribution.frequencyCosine,
                    detail: "原始 n-gram 计数余弦 [0,1]，越大频次结构越接近。",
                  },
                  {
                    label: "集合 Jaccard",
                    value: distribution.setJaccard,
                    detail: "特征交集 / 并集 [0,1]，只考虑是否出现，不考虑次数。",
                  },
                  {
                    label: "Total variation",
                    value: distribution.totalVariation,
                    detail: "½Σ|P−Q|，范围 [0,1]；越小分布差异越少。",
                  },
                ].map((metric) => (
                  <div key={metric.label} className="space-y-2 rounded-xl border p-4">
                    <h4 className="text-xs font-medium">{metric.label}</h4>
                    <p className="font-mono text-xl font-semibold">{metricNumber(metric.value)}</p>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">{metric.detail}</p>
                  </div>
                ))}
              </StaggerList>
              <div className="responsive-metrics bg-muted/30 rounded-lg border p-4 text-xs">
                <p>
                  n-gram 数量：{distribution.beforeTotal} / {distribution.afterTotal}
                  <br />
                  <span className="text-muted-foreground">
                    不同特征：{distribution.beforeUnique} / {distribution.afterUnique}
                  </span>
                </p>
                <p>
                  共同特征：{distribution.shared} / 并集 {distribution.union}
                  <br />
                  <span className="text-muted-foreground">
                    A 被 B 覆盖 {metricPercent(distribution.beforeCoverage)} · B 被 A 覆盖{" "}
                    {metricPercent(distribution.afterCoverage)}
                  </span>
                </p>
                <p>
                  熵 H(P) / H(Q)：{metricNumber(distribution.beforeEntropy)} / {metricNumber(distribution.afterEntropy)}{" "}
                  bit
                  <br />
                  <span className="text-muted-foreground">
                    JS distance = √divergence：{metricNumber(distribution.jensenShannonDistance)}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">差异特征 · {report.parameters.ngram}-gram</h3>
                <NativeSelect
                  aria-label="分布特征排序"
                  className="bg-background rounded-md border px-2 py-1.5 text-xs"
                  value={featureSort}
                  onChange={(event) => {
                    setFeatureSort(event.target.value as typeof featureSort);
                    setVisible(50);
                  }}
                >
                  <NativeSelectOption value="delta">绝对概率差 |Δp|</NativeSelectOption>
                  <NativeSelectOption value="contribution">JS 散度贡献</NativeSelectOption>
                  <NativeSelectOption value="frequency">两侧总频次</NativeSelectOption>
                </NativeSelect>
              </div>
              <div
                role="region"
                aria-label="分布差异特征表，可键盘滚动"
                tabIndex={0}
                className="focus-windows max-h-[60dvh] overflow-auto rounded-lg border"
              >
                <DataGridRecords
                  unwrapped
                  aria-label="分布差异特征与统计值"
                  className="w-full text-left text-xs"
                  records={features.slice(0, visible).map((feature, __gridIndex) => {
                    return {
                      id: String(JSON.stringify(feature.feature)),
                      cells: [
                        <DataGridCell className="max-w-72 p-3 font-mono break-all whitespace-pre-wrap">
                          {JSON.stringify(feature.feature)}
                        </DataGridCell>,
                        <DataGridCell className="p-3 font-mono">{feature.beforeCount}</DataGridCell>,
                        <DataGridCell className="p-3 font-mono">{feature.afterCount}</DataGridCell>,
                        <DataGridCell className="p-3 font-mono">
                          {metricNumber(feature.beforeProbability)}
                        </DataGridCell>,
                        <DataGridCell className="p-3 font-mono">{metricNumber(feature.afterProbability)}</DataGridCell>,
                        <DataGridCell className="p-3 font-mono">
                          {feature.delta > 0 ? "+" : ""}
                          {metricNumber(feature.delta)}
                        </DataGridCell>,
                        <DataGridCell className="p-3 font-mono">{metricNumber(feature.jsContribution)}</DataGridCell>,
                      ],
                      renderRow: (__gridCells: DataGridRowContent) => (
                        <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                      ),
                    };
                  })}
                  header={
                    <>
                      <DataGridHeader className="fluent-toolbar sticky top-0">
                        <DataGridRow>
                          {["特征单位数组", "A 频次", "B 频次", "P", "Q", "Δp = Q−P", "JS 贡献"].map((label) => (
                            <DataGridHead key={label} scope="col" className="p-3 font-medium whitespace-nowrap">
                              {label}
                            </DataGridHead>
                          ))}
                        </DataGridRow>
                      </DataGridHeader>
                    </>
                  }
                />
                {!features.length && (
                  <p className="text-muted-foreground p-4 text-xs">当前单位数小于 n，无法构造特征。</p>
                )}
              </div>
              {features.length > visible && (
                <Button size="sm" variant="outline" onClick={() => setVisible((value) => value + 50)}>
                  再显示 50 项（已显示 {visible} / {features.length}）
                </Button>
              )}
              <p className="text-muted-foreground text-xs">
                一元分布忽略次序；n&gt;1 只捕获局部次序。相同词袋可得到 cosine=1、JS=0，即使句意相反。完整特征表会写入
                JSON。
              </p>
            </>
          )}
        </>
      )}
    </Card>
  );
}
