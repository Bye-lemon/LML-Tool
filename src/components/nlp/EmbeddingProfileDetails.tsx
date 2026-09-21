import { Line, LineChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";
import { embeddingMetricHelp, type EmbeddingMetricKey } from "@/lib/nlp-embedding-metric-help";
import { ChartWorkbench } from "./ChartWorkbench";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function EmbeddingProfileDetails({ report }: { report: VectorAnalysis }) {
  const cosine = report.global.cosine;
  const spectrum = report.global.spectrum;
  const hasVariance = report.global.pc1 != null;
  const metrics: { label: string; value: number | null | undefined; metric: EmbeddingMetricKey; percent?: boolean }[] =
    [
      {
        label: "前 5 主成分占比",
        value: hasVariance ? spectrum.slice(0, 5).reduce((sum, row) => sum + row.ratio, 0) : null,
        metric: "pc5",
        percent: true,
      },
      {
        label: "前 10 主成分占比",
        value: hasVariance ? spectrum.slice(0, 10).reduce((sum, row) => sum + row.ratio, 0) : null,
        metric: "pc10",
        percent: true,
      },
      { label: "有效秩", value: report.global.effectiveRank, metric: "effectiveRank" },
      { label: "有效维度 D90", value: report.global.d90, metric: "dimension" },
      { label: "有效维度 D99", value: report.global.d99, metric: "dimension" },
      ...(["p05", "p25", "p50", "p75", "p95", "std"] as const).map((key) => ({
        label: `随机余弦 ${key === "std" ? "标准差" : key.toUpperCase()}`,
        value: cosine?.[key],
        metric: "quantile" as const,
      })),
      {
        label: "KNN 与随机背景差值",
        value: report.local.density && cosine ? report.local.density.mean - cosine.mean : null,
        metric: "knnContrast",
      },
      { label: "稳健低密度比例 · MAD", value: report.local.robustOutlierRate, metric: "robustOutlier", percent: true },
      { label: "低密度比例 · 3σ", value: report.local.threeSigmaRate, metric: "threeSigma", percent: true },
    ];
  return (
    <details className="bg-card rounded-xl border p-4">
      <summary className="cursor-pointer text-sm font-medium">分布分位数、谱集中度与低密度统计</summary>
      <div className="mt-3 max-h-80 overflow-auto">
        <Table aria-label="扩展向量统计">
          <TableHeader>
            <TableRow>
              <TableHead>指标</TableHead>
              <TableHead>当前值</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {metrics.map((item) => (
              <TableRow key={item.label}>
                <TableCell>
                  <MetricHeading metric={item.metric}>{item.label}</MetricHeading>
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {item.value == null
                    ? "不适用"
                    : item.percent
                      ? `${(item.value * 100).toFixed(2)}%`
                      : Number.isInteger(item.value)
                        ? item.value
                        : item.value.toFixed(5)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </details>
  );
}

export function KnnSimilarityChart({ report }: { report: VectorAnalysis }) {
  return (
    <ChartWorkbench
      title="近邻相似度随 K 变化"
      help={embeddingMetricHelp(
        "knnCurve",
        `候选范围：${report.options?.neighborScope === "sample" ? "分析样本" : "全库"}；分析锚点 ${report.sampleCount} 条。`,
      )}
      data={report.structure.purity}
      columns={[
        { key: "k", label: "K" },
        { key: "similarity", label: "平均近邻余弦", series: true },
      ]}
    >
      {({ data, inspect, hidden }) => (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} onClick={inspect} margin={{ left: -16, right: 16, top: 12 }}>
            <CartesianGrid stroke="var(--border)" />
            <XAxis dataKey="k" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
            <YAxis domain={[-1, 1]} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
            <Tooltip
              contentStyle={{
                background: "var(--popover)",
                border: "1px solid var(--border)",
                color: "var(--popover-foreground)",
              }}
            />
            {report.global.cosine && (
              <ReferenceLine
                y={report.global.cosine.mean}
                stroke="var(--chart-2)"
                strokeDasharray="5 3"
                label={{ value: "随机背景", position: "insideTopRight", fill: "var(--chart-2)", fontSize: 11 }}
              />
            )}
            <Line
              dataKey="similarity"
              name="平均近邻余弦"
              hide={hidden.has("similarity")}
              stroke="var(--chart-1)"
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartWorkbench>
  );
}
