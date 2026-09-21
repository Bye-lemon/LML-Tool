import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { VectorAnalysis, VectorThresholdProfile } from "@/lib/nlp-vector-lab";
import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ChartWorkbench } from "./ChartWorkbench";
import { EmbeddingMetricHelp } from "./EmbeddingMetricHelp";
import { Metric } from "./VectorMetric";

const weights: Record<VectorThresholdProfile["weighting"], string> = {
  census: "全部文本参与，等权汇总。",
  uniform: "均匀随机抽样，等权估计全库文本互检的平均水平。",
  poststratified: "按全库分组占比校正锚点权重；缺失标签作为独立抽样层。",
  sample: "仅统计样本内部互检，不外推全库。",
  uncoveredSample: "存在未抽中的分组：仅汇总当前锚点，不能视为全库期望。",
};
const percentage = (v: unknown) => `${(Number(v) * 100).toFixed(1)}%`;
const seriesNames: Record<string, string> = {
  mean: "平均邻居数",
  p50: "邻居数 P50",
  p90: "邻居数 P90",
  meanReturned: "平均返回数",
  randomMean: "随机背景估计",
  zeroRate: "零邻居比例",
  fillRate: "凑够 K 条的比例",
};

export function EmbeddingThresholdProfile({ report }: { report: VectorAnalysis }) {
  if (!report.thresholdProfile?.rows.length) {
    return (
      <p className="text-muted-foreground rounded-xl border p-4 text-xs">
        当前结果没有阈值近邻计数；重新分析向量库后显示。
      </p>
    );
  }
  return (
    <ThresholdWorkbench
      key={`${report.collection.id}:${report.seed}:${report.analysisMs}`}
      profile={report.thresholdProfile}
    />
  );
}

function ThresholdWorkbench({ profile }: { profile: VectorThresholdProfile }) {
  const [index, setIndex] = useState(() => {
    const initial = profile.rows.findIndex((row) => row.threshold >= 0.8);
    return initial < 0 ? profile.rows.length - 1 : initial;
  });
  const [k, setK] = useState(profile.topKValues.includes(10) ? 10 : profile.topKValues[0]);
  const [view, setView] = useState("counts");
  const data = profile.rows.map(({ topK, ...row }) => {
    const selected = topK.find((value) => value.k === k);
    return { ...row, k, fillRate: selected?.fillRate ?? null, meanReturned: selected?.meanReturned ?? null };
  });
  const current = data[index];
  const rates = view === "rates";
  const scope = `分析锚点 ${profile.anchorCount} 条 · ${profile.scope === "full" ? "全库" : "样本"}候选 ${profile.candidateCount} 条 · 排除自身。${weights[profile.weighting]}`;
  const controls = (
    <div className="space-y-3">
      <p className="text-muted-foreground text-xs">{scope}</p>
      <div className="threshold-controls grid items-end gap-3">
        <div className="min-w-0 space-y-2">
          <div className="flex items-center gap-1 text-xs">
            <label htmlFor="threshold-cutoff">相似度阈值 ≥ {current.threshold.toFixed(2)}</label>
            <EmbeddingMetricHelp metric="thresholdCurve" label="相似度阈值" />
          </div>
          <input
            id="threshold-cutoff"
            className="block w-full accent-[var(--primary)]"
            type="range"
            min={0}
            max={data.length - 1}
            step={1}
            value={index}
            onChange={(event) => setIndex(Number(event.target.value))}
          />
          <p className="text-muted-foreground text-xs">−1 至 1 · 步长 {profile.step} · 含等于阈值的记录</p>
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-1 text-xs">
            <label htmlFor="threshold-top-k">返回上限 Top-K</label>
            <EmbeddingMetricHelp metric="thresholdReturned" label="返回上限 Top-K" />
          </div>
          <NativeSelect id="threshold-top-k" value={k} onChange={(event) => setK(Number(event.target.value))}>
            {profile.topKValues.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {value}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <label className="text-xs" htmlFor="threshold-view">
            图表视图
          </label>
          <NativeSelect id="threshold-view" value={view} onChange={(event) => setView(event.target.value)}>
            <NativeSelectOption value="counts">近邻与返回数量</NativeSelectOption>
            <NativeSelectOption value="rates">覆盖与空结果</NativeSelectOption>
          </NativeSelect>
        </div>
      </div>
      <div className="analysis-metrics">
        <Metric label="平均邻居数" metric="thresholdMean" value={current.mean} />
        <Metric label="邻居数 P50" metric="thresholdQuantile" value={current.p50} />
        <Metric label="邻居数 P90" metric="thresholdQuantile" value={current.p90} />
        <Metric
          label="平均返回数"
          metric="thresholdReturned"
          value={current.meanReturned}
          help={`当前 Top-K = ${k}。`}
        />
        <Metric label="零邻居比例" metric="thresholdZero" value={current.zeroRate} percent />
        <Metric
          label="凑够 K 条的比例"
          metric="thresholdFill"
          value={current.fillRate}
          help={`当前 K = ${k}。`}
          percent
        />
      </div>
      <div className="flex items-start gap-1 text-xs">
        <p className="text-muted-foreground">
          {!profile.baselineAvailable
            ? "随机配对背景不适用：配对不足，或全库候选使用了未经配对权重校正的分层样本。"
            : current.randomHits === 0
              ? `当前阈值在 ${profile.pairCount} 个随机配对中未观测到命中；背景数量不作零值估计。`
              : `随机配对背景：约 ${current.randomMean?.toFixed(2)} 条；${current.randomHits} / ${profile.pairCount} 对达到阈值。${current.randomHits < 20 ? "尾部命中较少，估计可能不稳定。" : ""}`}
        </p>
        <EmbeddingMetricHelp metric="thresholdRandom" label="随机配对背景" />
      </div>
      {k >= profile.candidateCount && (
        <p className="text-xs">排除自身后最多 {Math.max(0, profile.candidateCount - 1)} 条候选，无法凑够当前 K。</p>
      )}
    </div>
  );
  return (
    <ChartWorkbench
      title="阈值—近邻数量"
      help={embeddingMetricHelp("thresholdCurve", scope)}
      controls={controls}
      data={data}
      selectedIndex={index}
      onSelect={setIndex}
      columns={[
        { key: "threshold", label: "相似度阈值" },
        { key: "mean", label: "平均邻居数", series: !rates, color: "var(--chart-1)" },
        { key: "p50", label: "邻居数 P50", series: !rates, color: "var(--chart-2)" },
        { key: "p90", label: "邻居数 P90", series: !rates, color: "var(--chart-3)" },
        { key: "meanReturned", label: "平均返回数", series: !rates, color: "var(--chart-4)" },
        {
          key: "randomMean",
          label: "随机背景估计",
          series: !rates && profile.baselineAvailable,
          color: "var(--muted-foreground)",
        },
        { key: "zeroRate", label: "零邻居比例", series: rates, color: "var(--chart-1)", format: percentage },
        { key: "fillRate", label: "凑够 K 条的比例", series: rates, color: "var(--chart-2)", format: percentage },
        { key: "k", label: "返回上限 K" },
        { key: "randomHits", label: "随机命中配对数" },
      ]}
    >
      {({ data: shown, inspect, hidden }) => (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={shown} onClick={inspect} margin={{ top: 15, right: 20, left: 0 }}>
            <CartesianGrid stroke="var(--border)" />
            <XAxis
              dataKey="threshold"
              type="number"
              domain={[shown[0]?.threshold ?? -1, shown.at(-1)?.threshold ?? 1]}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              domain={rates ? [0, 1] : [0, "auto"]}
              tickFormatter={rates ? percentage : undefined}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <Tooltip
              formatter={(value) => (rates ? percentage(value) : value)}
              contentStyle={{
                background: "var(--popover)",
                color: "var(--popover-foreground)",
                border: "1px solid var(--border)",
              }}
            />
            {current.threshold >= (shown[0]?.threshold ?? -1) &&
              current.threshold <= (shown.at(-1)?.threshold ?? 1) && (
                <ReferenceLine x={current.threshold} stroke="var(--foreground)" strokeDasharray="4 4" />
              )}
            {(rates
              ? ["zeroRate", "fillRate"]
              : ["mean", "p50", "p90", "meanReturned", ...(profile.baselineAvailable ? ["randomMean"] : [])]
            ).map((key, i) => (
              <Line
                key={key}
                dataKey={key}
                name={seriesNames[key]}
                type="stepAfter"
                stroke={key === "randomMean" ? "var(--muted-foreground)" : `var(--chart-${i + 1})`}
                strokeDasharray={key === "randomMean" ? "5 4" : undefined}
                hide={hidden.has(key)}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </ChartWorkbench>
  );
}
