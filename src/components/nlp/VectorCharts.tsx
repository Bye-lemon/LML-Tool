import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import type { ReactNode } from "react";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import type { Histogram, VectorAnalysis, VectorHit } from "@/lib/nlp-vector-lab";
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
function Plot({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <section className="bg-card min-w-0 space-y-3 rounded-xl border p-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <HelpTooltip label={`${title}说明`}>{help}</HelpTooltip>
      </div>
      <div className="h-56 min-w-0" role="img" aria-label={title}>
        {children}
      </div>
    </section>
  );
}
export function Metric({
  label,
  value,
  percent: asPercent = false,
  help,
}: {
  label: string;
  value: number | null | undefined;
  percent?: boolean;
  help?: string;
}) {
  return (
    <div className="bg-card min-w-0 rounded-xl border p-4">
      <div className="text-muted-foreground flex items-center gap-1 text-xs">
        {label}
        {help && <HelpTooltip label={`${label}说明`}>{help}</HelpTooltip>}
      </div>
      <p className="mt-2 font-mono text-xl tabular-nums">
        {value == null
          ? "不适用"
          : asPercent
            ? `${(value * 100).toFixed(1)}%`
            : Number.isInteger(value)
              ? value.toLocaleString()
              : value.toFixed(4)}
      </p>
    </div>
  );
}
function HistogramChart({
  title,
  help,
  data,
  threshold,
  onBinSelect,
}: {
  title: string;
  help: string;
  data: Histogram;
  threshold?: number | null;
  onBinSelect?: (index: number) => void;
}) {
  return (
    <div className="space-y-2">
      <Plot title={title} help={help}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ left: -20, right: 8, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="x" tick={tick} tickFormatter={number} />
            <YAxis tick={tick} allowDecimals={false} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `区间中心 ${number(Number(v))}`} />
            <Bar
              name="样本数"
              dataKey="count"
              fill={colors[0]}
              isAnimationActive={false}
              onClick={onBinSelect ? (_entry, index) => onBinSelect(index) : undefined}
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
export function VectorAnalysisCharts({
  report,
  onSelectLines,
}: {
  report: VectorAnalysis;
  onSelectLines?: (lines: number[]) => void;
}) {
  const structure = report.structure.intraHistogram.map((bin, i) => ({
    x: bin.x,
    intra: bin.count,
    inter: report.structure.interHistogram[i]?.count ?? 0,
  }));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="随机余弦均值"
          value={report.global.cosine?.mean}
          help={`排除自身配对，共 ${report.pairCount} 对；与 KNN 相似度联合观察方向集中程度。`}
        />
        <Metric
          label="第一主成分解释方差"
          value={report.global.pc1}
          percent
          help="中心化、L2 归一化向量的 PCA 方差占比。越大表示方差越集中于单一方向。"
        />
        <Metric
          label="有效维度 D95"
          value={report.global.d95}
          help="累计解释 95% 方差所需的主成分数量，针对本次分析样本。"
        />
        <Metric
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
      <div className="grid gap-4 lg:grid-cols-2">
        <HistogramChart
          title="随机余弦分布"
          help="横轴为余弦相似度区间中心，纵轴为配对数量。样本超过 200 条时，使用固定种子随机抽取 20000 对。"
          data={report.global.cosineHistogram}
        />
        <Plot
          title="PCA 谱与累计解释方差"
          help={`D90=${report.global.d90 ?? "不适用"}，D95=${report.global.d95 ?? "不适用"}，D99=${report.global.d99 ?? "不适用"}；有效秩=${report.global.effectiveRank?.toFixed(2) ?? "不适用"}。`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={report.global.spectrum} margin={{ left: -20, right: 12 }}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="pc" tick={tick} />
              <YAxis tick={tick} tickFormatter={percent} domain={[0, 1]} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => `${(v * 100).toFixed(2)}%`} />
              <Legend />
              <Line name="单个主成分" dataKey="ratio" stroke={colors[0]} dot={false} isAnimationActive={false} />
              <Line
                name="累计解释方差"
                dataKey="cumulative"
                stroke={colors[1]}
                strokeDasharray="5 3"
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </Plot>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label={`KNN 均值 · K=${report.k}`}
          value={report.local.density?.mean}
          help="每条向量与其最近 K 个其他向量的平均余弦相似度。"
        />
        <Metric
          label="Hubness Gini"
          value={report.local.gini}
          help="被其他样本选为近邻的次数分布，0 表示均匀，越大表示少数向量更常被检索到。"
        />
        <Metric
          label="Top 1% Hub 占比"
          value={report.local.top1Share}
          percent
          help="被选为近邻次数最多的前 1% 向量，占全部近邻位置的比例。"
        />
        <Metric
          label="低密度尾部占比 · P1"
          value={report.local.outlierRate}
          percent
          help={`按定义通常接近 1%，用于选择待检查语料，不能作为跨库质量指标。阈值=${report.local.outlierThreshold?.toFixed(4) ?? "不适用"}。稳健异常比例=${report.local.robustOutlierRate == null ? "不适用" : percent(report.local.robustOutlierRate)}；均值减 3σ 比例=${report.local.threeSigmaRate == null ? "不适用" : percent(report.local.threeSigmaRate)}。`}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <HistogramChart
          title="KNN 密度与离群分布"
          help="每条样本的 KNN 平均相似度分布；虚线标记低密度 P1 区间，离群样本见下方明细。"
          data={report.local.densityHistogram}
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
          help="横轴为被其他样本选为近邻的次数区间，纵轴为该区间内的向量数。"
          data={report.local.hubHistogram}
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
        <Plot
          title="Hubness Lorenz 曲线"
          help="按被选次数从低到高排序；横轴为累计向量比例，纵轴为累计近邻位置占比，虚线表示完全均匀。"
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={report.local.lorenz} margin={{ left: -20, right: 12 }}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="population" type="number" domain={[0, 1]} tick={tick} tickFormatter={percent} />
              <YAxis domain={[0, 1]} tick={tick} tickFormatter={percent} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => percent(v)} />
              <ReferenceLine
                segment={[
                  { x: 0, y: 0 },
                  { x: 1, y: 1 },
                ]}
                stroke="var(--muted-foreground)"
                strokeDasharray="4 3"
              />
              <Line name="近邻位置占比" dataKey="share" stroke={colors[0]} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </Plot>
        <Plot
          title="分组内 / 组间相似度"
          help={`同组 ${report.structure.intraPairs} 对，不同组 ${report.structure.interPairs} 对；只统计双方都有标签的样本对。`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={structure} margin={{ left: -20, right: 12 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="x" tick={tick} tickFormatter={number} />
              <YAxis tick={tick} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              <Bar name="组内" dataKey="intra" fill={colors[0]} isAnimationActive={false} />
              <Bar name="组间" dataKey="inter" fill={colors[1]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </Plot>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="组内内聚度" value={report.structure.intra?.mean} />
        <Metric label="组间相似度" value={report.structure.inter?.mean} />
        <Metric label="分离间隔（组内 − 组间）" value={report.structure.gap} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Plot title="邻域纯度随 K 变化" help="有标签锚点的邻居中，与自身同标签的比例；缺失标签邻居不进入分母。">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={report.structure.purity} margin={{ left: -20, right: 12 }}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="k" tick={tick} />
              <YAxis domain={[0, 1]} tick={tick} tickFormatter={percent} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line name="邻域纯度" dataKey="purity" stroke={colors[0]} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </Plot>
        <Plot
          title="邻域标签熵随 K 变化"
          help="邻居标签分布的 Shannon 熵（bit）。高熵表示邻域标签更多样，不直接等价于检索质量较差。"
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={report.structure.purity} margin={{ left: -20, right: 12 }}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="k" tick={tick} />
              <YAxis tick={tick} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line name="标签熵（bit）" dataKey="entropy" stroke={colors[1]} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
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
      help="分数越大表示方向越接近；分数不是相关概率。排序来自原始向量，图中显示前 30 条命中。"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={hits.slice(0, 30)} layout="vertical" margin={{ left: 0, right: 15 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis type="number" domain={[-1, 1]} tick={tick} />
          <YAxis type="category" dataKey="rank" tick={tick} width={30} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `排名 ${v}`} />
          <ReferenceLine x={threshold} stroke="var(--foreground)" strokeDasharray="4 3" />
          <Bar name="余弦相似度" dataKey="score" fill={colors[0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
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
              <TableHead>密度</TableHead>
              <TableHead>Hub</TableHead>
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
