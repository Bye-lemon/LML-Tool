import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { useState } from "react";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  DataGridCell,
  DataGridColumns,
  DataGridHead,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";
import { ChartWorkbench } from "./ChartWorkbench";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { Card } from "@/components/ui/card";

const fmt = (v: number | null | undefined) => (v == null ? "不适用" : v.toFixed(4));
const pct = (v: number | null) => (v == null ? "不适用" : `${(v * 100).toFixed(2)}%`);

const help = {
  density:
    "每条锚点最近 K 个邻居的平均余弦分布，排除自身。K 增大时密度通常下降，不代表质量变差。仅描述当前抽中的锚点。",
  hubs: "候选被分析锚点引用为最近 K 个邻居的次数分布。未被引用的候选计为零。不同 K 的总引用量不同，应结合 Gini 和头部占比比较。",
  lorenz: "按引用次数从低到高累计候选占比与引用占比。曲线越偏离对角线，引用越集中；Hub 不自动等于无用文本。",
  rates:
    "各 K 的 P0.5、P1、3σ 与 MAD 低密度比例。P0.5 是第 0.5 百分位，不是 P05（第 5 百分位）；使用严格小于阈值。尾部比例不是检索质量指标，MAD 为零时不适用。",
  entropy:
    "沿用已有标签熵的有效锚点。每条锚点以 H/log₂(C) 归一化，C 为其有标签邻居中的实际类别数，再对锚点求均值。C=1 时为零，无有效标签时不适用。范围 0–1，不表示检索质量或不同类别数下的绝对多样性。",
};
type View = keyof typeof help;

export function EmbeddingMultiscaleProfile({
  report,
  onSelectLines,
}: {
  report: VectorAnalysis;
  onSelectLines?: (lines: number[]) => void;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [selectedK, setK] = useState(report.k);
  const [view, setView] = useState<View>("density");
  const [page, setPage] = useState(0);
  const [review, setReview] = useState("density");
  const profile = report.multiscaleProfile;
  if (!profile) return <p className="text-muted-foreground text-sm">重新分析向量库后显示多 K 诊断。</p>;
  const row = profile.rows.find((r) => r.k === selectedK) ?? profile.rows[0];
  if (!row) return <p className="text-muted-foreground text-sm">没有可用的非自身近邻，多 K 诊断不适用。</p>;
  const entropy = report.structure.purity.find((r) => r.k === row.k);
  const data: Record<string, number | null>[] =
    view === "density"
      ? row.densityHistogram
      : view === "hubs"
        ? row.hubHistogram
        : view === "lorenz"
          ? row.lorenz
          : view === "entropy"
            ? report.structure.purity.map((r) => ({ k: r.k, normalizedEntropy: r.normalizedEntropy ?? null }))
            : profile.rows.map((r) => ({
                k: r.k,
                p005Rate: r.p005Rate,
                p01Rate: r.p01Rate,
                threeSigmaRate: r.threeSigmaRate,
                madRate: r.madRate,
              }));
  const x = view === "lorenz" ? "population" : view === "density" || view === "hubs" ? "x" : "k";
  const series =
    view === "rates"
      ? [
          ["p005Rate", "P0.5"],
          ["p01Rate", "P1"],
          ["threeSigmaRate", "3σ"],
          ["madRate", "MAD"],
        ]
      : view === "entropy"
        ? [["normalizedEntropy", "归一化邻域熵"]]
        : view === "lorenz"
          ? [["share", "累计引用占比"]]
          : [["count", view === "density" ? "锚点数" : "候选数"]];
  const reviewRows =
    review === "hubs"
      ? row.hubs.map((r) => ({ line: r.line, value: r.count })).sort((a, b) => b.value - a.value || a.line - b.line)
      : row.anchors
          .filter(
            (r) =>
              review === "density" ||
              (review === "p005" ? r.p005 : review === "p01" ? r.p01 : review === "mad" ? r.mad : r.threeSigma),
          )
          .map((r) => ({ line: r.line, value: r.density }))
          .sort((a, b) => a.value - b.value || a.line - b.line);
  const lastPage = Math.max(0, Math.ceil(reviewRows.length / 20) - 1);
  const currentPage = Math.min(page, lastPage);
  const metrics = [
    ["密度均值", fmt(row.density.mean)],
    ["密度标准差", fmt(row.density.std)],
    ["密度 P50 / P95", `${fmt(row.density.p50)} / ${fmt(row.density.p95)}`],
    [
      "密度均值 95% 置信区间",
      row.densityMeanCi ? `[${fmt(row.densityMeanCi.lower)}, ${fmt(row.densityMeanCi.upper)}]` : "不适用",
    ],
    ["Hubness Gini", fmt(row.gini)],
    ["Top 1% Hub 占比", pct(row.top1Share)],
    ["Top 5% Hub 占比", pct(row.top5Share)],
    ["P0.5 阈值 / 比例", `${fmt(row.p005Threshold)} / ${pct(row.p005Rate)}`],
    ["P1 阈值 / 比例", `${fmt(row.p01Threshold)} / ${pct(row.p01Rate)}`],
    ["3σ 阈值 / 比例", `${fmt(row.threeSigmaThreshold)} / ${pct(row.threeSigmaRate)}`],
    ["MAD 阈值 / 比例", `${fmt(row.madThreshold)} / ${pct(row.madRate)}`],
    ["归一化邻域熵", fmt(entropy?.normalizedEntropy)],
  ];
  return (
    <Card as="section" className="space-y-3 p-4" aria-label="多 K 邻域诊断">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">多 K 邻域诊断</h3>
        <HelpTooltip label="多 K 邻域诊断说明">
          复用同一组锚点和候选，以不同邻居数量观察密度、引用集中程度与低密度尾部。所有结果按当前锚点等权描述，分层抽样结果不代表全库加权估计。
        </HelpTooltip>
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="space-y-2 text-sm">
          邻居数量 K
          <NativeSelect
            aria-label="诊断邻居数量 K"
            value={row.k}
            onChange={(e) => {
              setK(Number(e.target.value));
              setPage(0);
            }}
          >
            {profile.rows.map((r) => (
              <NativeSelectOption key={r.k} value={r.k}>
                {r.k}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <label className="space-y-2 text-sm">
          图表
          <NativeSelect aria-label="多 K 诊断图表" value={view} onChange={(e) => setView(e.target.value as View)}>
            {(
              [
                ["density", "密度分布"],
                ["hubs", "Hubness 分布"],
                ["lorenz", "Lorenz 曲线"],
                ["rates", "异常比例随 K 变化"],
                ["entropy", "归一化邻域熵"],
              ] as const
            ).map(([key, label]) => (
              <NativeSelectOption key={key} value={key}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
      <p className="text-muted-foreground text-xs">
        锚点 {row.anchors.length} 条 · 候选 {row.hubs.length} 条 · 当前 K={row.k}；分布与明细随 K 切换，趋势图展示全部
        K。
      </p>
      <ChartWorkbench
        key={`${view}:${row.k}`}
        title="多 K 分析图"
        help={help[view]}
        data={data}
        columns={[
          { key: x, label: x === "k" ? "K" : x === "population" ? "累计候选占比" : "区间中心" },
          ...series.map(([key, label]) => ({ key, label, series: true })),
        ]}
      >
        {({ data: shown, inspect, hidden }) => (
          <div className="h-full w-full">
            {view === "density" || view === "hubs" ? (
              <CartesianChart
                data={shown}
                x={{
                  key: x,
                  format: (v: number) => Number(v.toFixed(3)).toString(),
                }}
                y={{
                  integer: true,
                }}
                series={[
                  {
                    key: "count",
                    kind: "bar",
                    color: "var(--chart-1)",
                    hidden: hidden.has("count"),
                    fill: "var(--chart-1)",
                  },
                ]}
                references={[]}
                onSelect={inspect}
              />
            ) : (
              <CartesianChart
                data={shown}
                x={{
                  key: x,
                }}
                y={{
                  domain:
                    view === "rates" ? [0, (maximum: number) => Math.min(1, Math.max(0.01, maximum * 1.1))] : [0, 1],
                  format: view === "rates" || view === "lorenz" ? (value) => pct(Number(value)) : undefined,
                }}
                series={[
                  series.map(([key, label], i) => ({
                    key: key,
                    label: label,
                    kind: "line",
                    color: `var(--chart-${i + 1})`,
                    hidden: hidden.has(key),
                    points: true,
                  })),
                ]}
                references={[
                  view === "lorenz" && {
                    segment: [
                      {
                        x: shown[0]?.population ?? 0,
                        y: shown[0]?.population ?? 0,
                      },
                      {
                        x: shown.at(-1)?.population ?? 1,
                        y: shown.at(-1)?.population ?? 1,
                      },
                    ],
                    color: "var(--muted-foreground)",
                    dash: "4 3",
                  },
                ]}
                onSelect={inspect}
              />
            )}
          </div>
        )}
      </ChartWorkbench>
      {view === "entropy" && !report.structure.purity.some((r) => r.normalizedEntropy != null) && (
        <p className="text-sm">没有可用的标签邻域，归一化邻域熵不适用；其他多 K 统计仍可使用。</p>
      )}
      <div className="flex items-center gap-2 text-sm">
        当前 K 统计
        <HelpTooltip label="当前 K 统计说明">
          密度为最近 K 条的平均余弦；Gini 为引用集中度。Top 1% / 5%
          按候选数向上取整，分母是实际引用总数。小库的两项可能相同。P0.5 / P1 使用当前密度分位数，3σ
          为均值减三倍标准差，MAD 为中位数减 3.5×1.4826×MAD。归一化熵只使用已有标签，缺失值不作为类别。
        </HelpTooltip>
      </div>
      <DataGridScrollRegion label="多 K 当前统计，可键盘滚动" className="max-h-80">
        <DataGridRecords
          unwrapped
          aria-label="多 K 当前统计"
          records={metrics.map(([label, value], __gridIndex) => {
            return {
              id: String(label),
              cells: [
                <DataGridHead scope="row" className="h-auto font-normal">
                  {label}
                </DataGridHead>,
                <DataGridCell className="font-mono">{value}</DataGridCell>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
            };
          })}
          header={
            <>
              <DataGridColumns labels={["指标", "当前值"]} />
            </>
          }
        />
      </DataGridScrollRegion>
      <p className="text-muted-foreground text-xs">
        {profile.ciUnavailableReason
          ? `置信区间不适用：${profile.ciUnavailableReason}。`
          : `95% 百分位 Bootstrap 区间：固定候选及近邻，均匀重采样锚点 ${profile.bootstrapReplicates} 次；未作有限总体修正。不覆盖模型、候选库变化或真实 Query 的不确定性；少量锚点时区间可能不稳定。`}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">
          复核范围
          <NativeSelect
            aria-label="多 K 复核范围"
            value={review}
            onChange={(e) => {
              setReview(e.target.value);
              setPage(0);
            }}
          >
            {[
              ["density", "全部锚点（密度升序）"],
              ["hubs", "全部候选（引用降序）"],
              ["p005", "P0.5 低密度"],
              ["p01", "P1 低密度"],
              ["threeSigma", "3σ 低密度"],
              ["mad", "MAD 低密度"],
            ].map(([key, label]) => (
              <NativeSelectOption key={key} value={key}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <span className="text-xs">
          {reviewRows.length} 条 · 第 {currentPage + 1} / {lastPage + 1} 页
        </span>
        <Button
          ref={previousRef}
          size="sm"
          variant="outline"
          disabled={currentPage === 0}
          onClick={(e) => navigate("previous", e.currentTarget, () => setPage(currentPage - 1))}
        >
          上一页
        </Button>
        <Button
          ref={nextRef}
          size="sm"
          variant="outline"
          disabled={currentPage === lastPage}
          onClick={(e) => navigate("next", e.currentTarget, () => setPage(currentPage + 1))}
        >
          下一页
        </Button>
        {onSelectLines && (
          <Button size="sm" disabled={!reviewRows.length} onClick={() => onSelectLines(reviewRows.map((r) => r.line))}>
            选择当前复核范围
          </Button>
        )}
      </div>
      {review === "mad" && row.madRate == null && <p className="text-sm">MAD 为零，稳健异常不适用。</p>}
      <DataGridScrollRegion label="多 K 语料明细，可键盘滚动" className="max-h-72" focusable={reviewRows.length > 0}>
        <DataGridRecords
          unwrapped
          aria-label="多 K 语料明细"
          records={reviewRows.slice(currentPage * 20, currentPage * 20 + 20).map((r, __gridIndex) => {
            return {
              id: String(r.line),
              cells: [
                <DataGridHead scope="row" className="h-auto font-normal">
                  {onSelectLines ? (
                    <Button size="sm" variant="ghost" onClick={() => onSelectLines([r.line])}>
                      源行 {r.line}
                    </Button>
                  ) : (
                    r.line
                  )}
                </DataGridHead>,
                <DataGridCell>{review === "hubs" ? r.value : fmt(r.value)}</DataGridCell>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
            };
          })}
          header={
            <>
              <DataGridColumns labels={["源行", review === "hubs" ? "引用次数" : "密度"]} />
            </>
          }
        />
      </DataGridScrollRegion>
    </Card>
  );
}
