import { EmbeddingProfileDetails, KnnSimilarityChart } from "./EmbeddingProfileDetails";
import { EmbeddingThresholdProfile } from "./EmbeddingThresholdProfile";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { Metric } from "./VectorMetric";
import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { ChartWorkbench as Plot } from "./ChartWorkbench";
import { useState, type ReactNode } from "react";
import "./analysis-workspace.css";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import type { Histogram, ProjectionPoint, VectorAnalysis, VectorHit } from "@/lib/nlp-vector-lab";
import { histogramLines } from "@/lib/nlp-vector-projection";

const tick = { fill: "var(--muted-foreground)", fontSize: 11 };
const tooltipStyle = {
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  fontSize: 12,
};
const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const number = (value: number) => Number(value.toFixed(3)).toString();
const percent = (value: number) => `${(value * 100).toFixed(0)}%`;
export { Metric } from "./VectorMetric";
function HistogramChart({
  title,
  help,
  data,
  threshold,
  onBinSelect,
  points,
  field,
}: {
  title: string;
  help: string;
  data: Histogram;
  threshold?: number | null;
  onBinSelect?: (index: number) => void;
  points?: ProjectionPoint[];
  field?: "density" | "hub";
}) {
  return (
    <div className="space-y-2">
      <Plot
        title={title}
        data={data}
        columns={[
          { key: "x", label: "区间中心" },
          { key: "count", label: "样本数", series: true },
        ]}
        onSelect={onBinSelect}
        inspectContent={
          points && field
            ? (index) => {
                const lines = new Set(histogramLines(points, data, index, field));
                const rows = points.filter((point) => lines.has(point.line));
                return (
                  <div className="space-y-2 border-t pt-3">
                    <h4 className="text-xs font-medium">区间语料 · {rows.length} 条</h4>
                    <div className="max-h-72 space-y-2 overflow-auto">
                      {rows.slice(0, 50).map((point) => (
                        <p key={point.line} className="bg-card rounded border p-2 text-xs break-words">
                          <span className="text-muted-foreground">
                            源行 {point.line} · {point.label ?? "无标签"}
                          </span>
                          <br />
                          {point.text}
                        </p>
                      ))}
                    </div>
                    <p className="text-muted-foreground text-xs">此处为文本预览，完整原文见页面选中语料。</p>
                    {rows.length > 50 && (
                      <p className="text-xs">显示前 50 条{onBinSelect && "，完整选择已同步至分析页面"}。</p>
                    )}
                  </div>
                );
              }
            : undefined
        }
        help={help}
      >
        {({ data: viewData, inspect, hidden }) => (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart onClick={inspect} data={viewData} margin={{ left: -20, right: 8, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="x" tick={tick} tickFormatter={number} />
              <YAxis tick={tick} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `区间中心 ${number(Number(v))}`} />
              <Bar
                name="样本数"
                dataKey="count"
                hide={hidden.has("count")}
                fill={colors[0]}
                isAnimationActive={false}
                cursor={onBinSelect ? "pointer" : undefined}
              />
              {threshold != null && (
                <ReferenceLine
                  x={data.reduce(
                    (best, b) => (Math.abs(b.x - threshold) < Math.abs(best - threshold) ? b.x : best),
                    data[0]?.x ?? 0,
                  )}
                  stroke="var(--foreground)"
                  strokeDasharray="4 3"
                  label={{ value: "P1", fill: "var(--foreground)", fontSize: 10 }}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        )}
      </Plot>
      {onBinSelect && (
        <details className="rounded-md border p-2">
          <summary className="cursor-pointer text-xs">按区间选择语料</summary>
          <div className="mt-2 flex max-h-32 flex-wrap gap-1 overflow-auto">
            {data.map((bin, index) => (
              <Button
                key={index}
                size="sm"
                variant="outline"
                disabled={!bin.count}
                aria-label={`${title}：选择中心 ${number(bin.x)} 的区间，${bin.count} 条`}
                onClick={() => onBinSelect(index)}
              >
                {number(bin.x)} · {bin.count}
              </Button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
export function VectorAnalysisCharts(props: {
  report: VectorAnalysis;
  onSelectLines?: (lines: number[]) => void;
  projection?: ReactNode;
}) {
  return (
    <VectorAnalysisChartsView
      key={`${props.report.collection.id}:${props.report.seed}:${props.report.analysisMs}`}
      {...props}
    />
  );
}
function VectorAnalysisChartsView({
  report,
  onSelectLines,
  projection,
}: {
  report: VectorAnalysis;
  onSelectLines?: (lines: number[]) => void;
  projection?: ReactNode;
}) {
  const structure = report.structure.intraHistogram.map((bin, i) => ({
    x: bin.x,
    intra: bin.count,
    inter: report.structure.interHistogram[i]?.count ?? 0,
  }));
  return (
    <div className="analysis-workspace space-y-4">
      <div className={projection ? "analysis-overview" : undefined}>
        {projection && <div className="min-w-0">{projection}</div>}
        <div className="min-w-0 space-y-3">
          <div className="analysis-metrics">
            <Metric
              label="随机余弦均值"
              metric="randomCosine"
              value={report.global.cosine?.mean}
              help={`排除自身配对，共 ${report.pairCount} 对；与 KNN 相似度联合观察方向集中程度。`}
            />
            <Metric label="第一主成分解释方差" metric="pc1" value={report.global.pc1} percent />
            <Metric label="有效维度 D95" metric="dimension" value={report.global.d95} />
            <Metric
              metric={report.global.maxRank !== undefined ? "rankUniformity" : "originalRankRatio"}
              label={report.global.maxRank !== undefined ? "有效秩 / 可达秩上限" : "有效秩 / 原始维度"}
              value={report.global.maxRank !== undefined ? report.global.normalizedIsotropy : report.global.isotropy}
              percent
              help={
                report.global.maxRank !== undefined
                  ? `可达秩上限为 min(样本数 − 1, 维度) = ${report.global.maxRank}；用于比较谱均匀程度，不是检索质量分。有效秩 / 原始维度=${report.global.isotropy == null ? "不适用" : percent(report.global.isotropy)}。`
                  : "对 PCA 特征值占比计算熵有效秩，再除以原始维度。受样本数限制，不适合直接比较不同规模的样本。"
              }
            />
          </div>
          <EmbeddingProfileDetails report={report} />
          <EmbeddingThresholdProfile report={report} />
        </div>
      </div>
      <div className="analysis-chart-grid">
        <HistogramChart
          title="随机余弦分布"
          help={embeddingMetricHelp(
            "cosineDistribution",
            "横轴为余弦相似度区间中心，纵轴为配对数量。样本超过 200 条时，使用固定种子随机抽取 20000 对。",
          )}
          data={report.global.cosineHistogram}
        />
        <Plot
          title="PCA 谱与累计解释方差"
          data={report.global.spectrum}
          columns={[
            { key: "pc", label: "主成分" },
            { key: "ratio", label: "单个主成分", series: true, format: (v) => percent(Number(v)) },
            { key: "cumulative", label: "累计解释方差", series: true, format: (v) => percent(Number(v)) },
          ]}
          help={embeddingMetricHelp(
            "spectrum",
            `D90=${report.global.d90 ?? "不适用"}，D95=${report.global.d95 ?? "不适用"}，D99=${report.global.d99 ?? "不适用"}；有效秩=${report.global.effectiveRank?.toFixed(2) ?? "不适用"}。`,
          )}
        >
          {({ data: viewData, inspect, hidden }) => (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart onClick={inspect} data={viewData} margin={{ left: -20, right: 12 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis dataKey="pc" tick={tick} />
                <YAxis tick={tick} tickFormatter={percent} domain={[0, 1]} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => `${(v * 100).toFixed(2)}%`} />
                <Line
                  name="单个主成分"
                  dataKey="ratio"
                  hide={hidden.has("ratio")}
                  stroke={colors[0]}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  name="累计解释方差"
                  dataKey="cumulative"
                  hide={hidden.has("cumulative")}
                  stroke={colors[1]}
                  strokeDasharray="5 3"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Plot>
      </div>
      <div className="analysis-metrics">
        <Metric label={`KNN 均值 · K=${report.k}`} metric="density" value={report.local.density?.mean} />
        <Metric label="Hubness Gini" metric="gini" value={report.local.gini} />
        <Metric label="Top 1% Hub 占比" metric="hubShare" value={report.local.top1Share} percent />
        <Metric
          label="低密度尾部占比 · P1"
          metric="tail"
          value={report.local.outlierRate}
          percent
          help={`当前 P1 阈值=${report.local.outlierThreshold?.toFixed(4) ?? "不适用"}。MAD 与 3σ 指标见扩展统计。`}
        />
      </div>
      <div className="analysis-chart-grid">
        <HistogramChart
          title="KNN 密度与离群分布"
          help={embeddingMetricHelp(
            "densityDistribution",
            "每条样本的 KNN 平均相似度分布；虚线标记低密度 P1 区间，离群样本见下方明细。",
          )}
          data={report.local.densityHistogram}
          points={report.projection.points}
          field="density"
          threshold={report.local.outlierThreshold}
          onBinSelect={
            onSelectLines
              ? (index) =>
                  onSelectLines(
                    histogramLines(report.projection.points, report.local.densityHistogram, index, "density"),
                  )
              : undefined
          }
        />
        <HistogramChart
          title="Hubness 分布"
          help={embeddingMetricHelp("hubDistribution", "横轴为被其他样本选为近邻的次数区间，纵轴为该区间内的向量数。")}
          data={report.local.hubHistogram}
          points={report.projection.allPoints ?? report.projection.points}
          field="hub"
          onBinSelect={
            onSelectLines
              ? (index) =>
                  onSelectLines(
                    histogramLines(
                      report.projection.allPoints ?? report.projection.points,
                      report.local.hubHistogram,
                      index,
                      "hub",
                    ),
                  )
              : undefined
          }
        />
        <KnnSimilarityChart report={report} />
        <Plot
          title="Hubness Lorenz 曲线"
          data={report.local.lorenz}
          columns={[
            { key: "population", label: "累计向量比例", format: (v) => percent(Number(v)) },
            { key: "share", label: "近邻位置占比", series: true, format: (v) => percent(Number(v)) },
          ]}
          help={embeddingMetricHelp(
            "lorenz",
            "按被选次数从低到高排序；横轴为累计向量比例，纵轴为累计近邻位置占比，虚线表示完全均匀。",
          )}
        >
          {({ data: viewData, inspect, hidden }) => (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart onClick={inspect} data={viewData} margin={{ left: -20, right: 12 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis
                  dataKey="population"
                  type="number"
                  domain={[viewData[0]?.population ?? 0, viewData.at(-1)?.population ?? 1]}
                  tick={tick}
                  tickFormatter={percent}
                />
                <YAxis domain={[0, 1]} tick={tick} tickFormatter={percent} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => percent(v)} />
                <ReferenceLine
                  segment={[
                    { x: viewData[0]?.population ?? 0, y: viewData[0]?.population ?? 0 },
                    { x: viewData.at(-1)?.population ?? 1, y: viewData.at(-1)?.population ?? 1 },
                  ]}
                  stroke="var(--muted-foreground)"
                  strokeDasharray="4 3"
                />
                <Line
                  name="近邻位置占比"
                  dataKey="share"
                  hide={hidden.has("share")}
                  stroke={colors[0]}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Plot>
      </div>
      <div className="analysis-metrics">
        <Metric label="组内内聚度" metric="cohesion" value={report.structure.intra?.mean} />
        <Metric label="组间相似度" metric="inter" value={report.structure.inter?.mean} />
        <Metric label="分离间隔（组内 − 组间）" metric="separation" value={report.structure.gap} />
      </div>
      <div className="analysis-chart-grid">
        <Plot
          title="分组内 / 组间相似度"
          data={structure}
          columns={[
            { key: "x", label: "区间中心" },
            { key: "intra", label: "组内", series: true },
            { key: "inter", label: "组间", series: true },
          ]}
          help={embeddingMetricHelp(
            "groupDistributions",
            `同组 ${report.structure.intraPairs} 对，不同组 ${report.structure.interPairs} 对；只统计双方都有标签的样本对。`,
          )}
        >
          {({ data: viewData, inspect, hidden }) => (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart onClick={inspect} data={viewData} margin={{ left: -20, right: 12 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="x" tick={tick} tickFormatter={number} />
                <YAxis tick={tick} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar
                  name="组内"
                  dataKey="intra"
                  hide={hidden.has("intra")}
                  fill={colors[0]}
                  isAnimationActive={false}
                />
                <Bar
                  name="组间"
                  dataKey="inter"
                  hide={hidden.has("inter")}
                  fill={colors[1]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Plot>
        <Plot
          title="邻域纯度随 K 变化"
          data={report.structure.purity}
          columns={[
            { key: "k", label: "K" },
            { key: "purity", label: "邻域纯度", series: true },
          ]}
          help={embeddingMetricHelp("purity", "有标签锚点的邻居中，与自身同标签的比例；缺失标签邻居不进入分母。")}
        >
          {({ data: viewData, inspect, hidden }) => (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart onClick={inspect} data={viewData} margin={{ left: -20, right: 12 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis dataKey="k" tick={tick} />
                <YAxis domain={[0, 1]} tick={tick} tickFormatter={percent} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  name="邻域纯度"
                  dataKey="purity"
                  hide={hidden.has("purity")}
                  stroke={colors[0]}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Plot>
        <Plot
          title="邻域标签熵随 K 变化"
          data={report.structure.purity}
          columns={[
            { key: "k", label: "K" },
            { key: "entropy", label: "标签熵（bit）", series: true, color: "var(--chart-2)" },
          ]}
          help={embeddingMetricHelp(
            "entropy",
            "邻居标签分布的 Shannon 熵（bit）。高熵表示邻域标签更多样，不直接等价于检索质量较差。",
          )}
        >
          {({ data: viewData, inspect, hidden }) => (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart onClick={inspect} data={viewData} margin={{ left: -20, right: 12 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis dataKey="k" tick={tick} />
                <YAxis tick={tick} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  name="标签熵（bit）"
                  dataKey="entropy"
                  hide={hidden.has("entropy")}
                  stroke={colors[1]}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Plot>
      </div>
    </div>
  );
}

export { VectorProjection } from "./VectorProjectionView";

export function RetrievalScoreChart({ hits, threshold }: { hits: VectorHit[]; threshold: number }) {
  return (
    <Plot
      title="检索结果余弦相似度"
      data={hits.slice(0, 30)}
      columns={[
        { key: "rank", label: "排名" },
        { key: "score", label: "余弦相似度", series: true },
        { key: "line", label: "源行" },
        { key: "text", label: "语料" },
      ]}
      help={embeddingMetricHelp(
        "dense",
        "分数越大表示方向越接近；分数不是相关概率。排序来自原始向量，图中显示前 30 条命中。",
      )}
    >
      {({ data: viewData, inspect, hidden }) => (
        <ResponsiveContainer width="100%" height="100%">
          <BarChart onClick={inspect} data={viewData} layout="vertical" margin={{ left: 0, right: 15 }}>
            <CartesianGrid horizontal={false} stroke="var(--border)" />
            <XAxis type="number" domain={[-1, 1]} tick={tick} />
            <YAxis type="category" dataKey="rank" tick={tick} width={30} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `排名 ${v}`} />
            <ReferenceLine x={threshold} stroke="var(--foreground)" strokeDasharray="4 3" />
            <Bar
              name="余弦相似度"
              dataKey="score"
              hide={hidden.has("score")}
              fill={colors[0]}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      )}
    </Plot>
  );
}
export function VectorNeighborhoodTable({
  report,
  onSelect,
}: {
  report: VectorAnalysis;
  onSelect: (line: number) => void;
}) {
  const [sort, setSort] = useState<"hub" | "density">("hub");
  const rows = [...report.projection.points]
    .sort((a, b) =>
      sort === "hub" ? b.hub - a.hub || a.line - b.line : (a.density ?? 0) - (b.density ?? 0) || a.line - b.line,
    )
    .slice(0, 20);
  return (
    <section className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-medium">邻域样本明细 · 前 20 条</h3>
        <div className="flex gap-2">
          <Button size="sm" variant={sort === "hub" ? "secondary" : "outline"} onClick={() => setSort("hub")}>
            高 Hubness
          </Button>
          <Button size="sm" variant={sort === "density" ? "secondary" : "outline"} onClick={() => setSort("density")}>
            低密度 / 离群点
          </Button>
        </div>
      </div>
      <div className="max-h-80 overflow-auto">
        <Table unwrapped className="w-full text-left text-xs">
          <TableHeader>
            <TableRow className="border-b">
              <TableHead className="p-2">源行</TableHead>
              <TableHead>分组</TableHead>
              <TableHead>
                <MetricHeading metric="density">密度</MetricHeading>
              </TableHead>
              <TableHead>
                <MetricHeading metric="hubDistribution">Hub</MetricHeading>
              </TableHead>
              <TableHead>语料</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => (
              <TableRow key={p.line} className="border-b">
                <TableCell className="p-2">
                  <Button
                    variant="ghost"
                    size="bare"
                    className="text-primary underline"
                    onClick={() => onSelect(p.line)}
                  >
                    {p.line}
                  </Button>
                </TableCell>
                <TableCell className="max-w-28 break-all">{p.label ?? "—"}</TableCell>
                <TableCell className="p-2 tabular-nums">
                  {p.density?.toFixed(4) ?? "—"}
                  {p.outlier && " · P1"}
                </TableCell>
                <TableCell className="p-2">{p.hub}</TableCell>
                <TableCell className="max-w-xl p-2 break-words">{p.text}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
