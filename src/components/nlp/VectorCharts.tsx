import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { EmbeddingProfileDetails, KnnSimilarityChart } from "./EmbeddingProfileDetails";
import { EmbeddingThresholdProfile } from "./EmbeddingThresholdProfile";
import { EmbeddingMultiscaleProfile } from "./EmbeddingMultiscaleProfile";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { Metric } from "./VectorMetric";
import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import {
  DataGridHeader,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { ChartWorkbench as Plot } from "./ChartWorkbench";
import { useState, type ReactNode } from "react";
import "./analysis-workspace.css";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { Button } from "@/components/ui/button";
import type { Histogram, ProjectionPoint, VectorAnalysis } from "@/lib/nlp-vector-lab";
import { histogramLines } from "@/lib/nlp-vector-projection";
import { Card } from "@/components/ui/card";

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
          <CartesianChart
            data={viewData}
            x={{
              key: "x",
              format: number,
            }}
            y={{
              integer: true,
            }}
            series={[
              {
                key: "count",
                label: "样本数",
                kind: "bar",
                color: colors[0],
                hidden: hidden.has("count"),
                fill: colors[0],
              },
            ]}
            references={[
              threshold != null && {
                x: data.reduce(
                  (best, b) => (Math.abs(b.x - threshold) < Math.abs(best - threshold) ? b.x : best),
                  data[0]?.x ?? 0,
                ),
                color: "var(--foreground)",
                dash: "4 3",
                label: {
                  value: "P1",
                  fill: "var(--foreground)",
                  fontSize: 10,
                },
              },
            ]}
            onSelect={inspect}
            formatLabel={(v) => `区间中心 ${number(Number(v))}`}
          />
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
            <CartesianChart
              data={viewData}
              x={{
                key: "pc",
              }}
              y={{
                domain: [0, 1],
                format: percent,
              }}
              series={[
                {
                  key: "ratio",
                  label: "单个主成分",
                  kind: "line",
                  color: colors[0],
                  hidden: hidden.has("ratio"),
                  points: false,
                },
                {
                  key: "cumulative",
                  label: "累计解释方差",
                  kind: "line",
                  color: colors[1],
                  hidden: hidden.has("cumulative"),
                  points: false,
                  dash: "5 3",
                },
              ]}
              references={[]}
              onSelect={inspect}
              formatValue={(v) => (typeof v === "number" ? `${(v * 100).toFixed(2)}%` : "不适用")}
            />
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
            <CartesianChart
              data={viewData}
              x={{
                key: "population",
                numeric: true,
                domain: [viewData[0]?.population ?? 0, viewData.at(-1)?.population ?? 1],
                format: percent,
              }}
              y={{
                domain: [0, 1],
                format: percent,
              }}
              series={[
                {
                  key: "share",
                  label: "近邻位置占比",
                  kind: "line",
                  color: colors[0],
                  hidden: hidden.has("share"),
                  points: false,
                },
              ]}
              references={[
                {
                  segment: [
                    {
                      x: viewData[0]?.population ?? 0,
                      y: viewData[0]?.population ?? 0,
                    },
                    {
                      x: viewData.at(-1)?.population ?? 1,
                      y: viewData.at(-1)?.population ?? 1,
                    },
                  ],
                  color: "var(--muted-foreground)",
                  dash: "4 3",
                },
              ]}
              onSelect={inspect}
              formatValue={(v) => (typeof v === "number" ? percent(v) : "不适用")}
            />
          )}
        </Plot>
      </div>
      <EmbeddingMultiscaleProfile report={report} onSelectLines={onSelectLines} />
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
            <CartesianChart
              data={viewData}
              x={{
                key: "x",
                format: number,
              }}
              y={{}}
              series={[
                {
                  key: "intra",
                  label: "组内",
                  kind: "bar",
                  color: colors[0],
                  hidden: hidden.has("intra"),
                  fill: colors[0],
                },
                {
                  key: "inter",
                  label: "组间",
                  kind: "bar",
                  color: colors[1],
                  hidden: hidden.has("inter"),
                  fill: colors[1],
                },
              ]}
              references={[]}
              onSelect={inspect}
            />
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
            <CartesianChart
              data={viewData}
              x={{
                key: "k",
              }}
              y={{
                domain: [0, 1],
                format: percent,
              }}
              series={[
                {
                  key: "purity",
                  label: "邻域纯度",
                  kind: "line",
                  color: colors[0],
                  hidden: hidden.has("purity"),
                  points: true,
                },
              ]}
              references={[]}
              onSelect={inspect}
            />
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
            <CartesianChart
              data={viewData}
              x={{
                key: "k",
              }}
              y={{}}
              series={[
                {
                  key: "entropy",
                  label: "标签熵（bit）",
                  kind: "line",
                  color: colors[1],
                  hidden: hidden.has("entropy"),
                  points: true,
                },
              ]}
              references={[]}
              onSelect={inspect}
            />
          )}
        </Plot>
      </div>
    </div>
  );
}

export { VectorProjection } from "./VectorProjectionView";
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
    <Card as="section" className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">邻域样本明细 · 前 20 条</h3>
        <div className="flex gap-2">
          <Button size="sm" variant={sort === "hub" ? "secondary" : "outline"} onClick={() => setSort("hub")}>
            高 Hubness
          </Button>
          <Button size="sm" variant={sort === "density" ? "secondary" : "outline"} onClick={() => setSort("density")}>
            低密度 / 离群点
          </Button>
        </div>
      </div>
      <DataGridScrollRegion label="邻域样本明细，可键盘滚动" className="max-h-80" focusable={rows.length > 0}>
        <DataGridRecords
          unwrapped
          aria-label="邻域样本明细"
          className="w-full text-left text-xs"
          records={rows.map((p, __gridIndex) => {
            return {
              id: String(p.line),
              cells: [
                <DataGridHead scope="row" className="h-auto p-2 font-normal">
                  <Button
                    variant="ghost"
                    size="bare"
                    className="text-primary underline"
                    onClick={() => onSelect(p.line)}
                  >
                    {p.line}
                  </Button>
                </DataGridHead>,
                <DataGridCell className="max-w-28 break-all">{p.label ?? "—"}</DataGridCell>,
                <DataGridCell className="p-2 tabular-nums">
                  {p.density?.toFixed(4) ?? "—"}
                  {p.outlier && " · P1"}
                </DataGridCell>,
                <DataGridCell className="p-2">{p.hub}</DataGridCell>,
                <DataGridCell className="max-w-xl p-2 break-words">{p.text}</DataGridCell>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => (
                <DataGridRow className="border-b">{__gridCells}</DataGridRow>
              ),
            };
          })}
          header={
            <>
              <DataGridHeader>
                <DataGridRow className="border-b">
                  <DataGridHead scope="col" className="p-2">
                    源行
                  </DataGridHead>
                  <DataGridHead scope="col">分组</DataGridHead>
                  <DataGridHead scope="col">
                    <MetricHeading metric="density">密度</MetricHeading>
                  </DataGridHead>
                  <DataGridHead scope="col">
                    <MetricHeading metric="hubDistribution">Hub</MetricHeading>
                  </DataGridHead>
                  <DataGridHead scope="col">语料</DataGridHead>
                </DataGridRow>
              </DataGridHeader>
            </>
          }
        />
      </DataGridScrollRegion>
    </Card>
  );
}
