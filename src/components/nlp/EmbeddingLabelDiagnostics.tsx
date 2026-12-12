import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { useMemo, useState } from "react";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DataGridColumns,
  DataGridCell,
  DataGridHead,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { exportVectorJson, vectorGroup, type VectorAnalysis, type VectorDataset } from "@/lib/nlp-vector-lab";
import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { ChartWorkbench } from "./ChartWorkbench";
import { Metric } from "./VectorMetric";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { Card } from "@/components/ui/card";

const fmt = (value: number | null) => (value == null ? "不适用" : value.toFixed(4));

export function EmbeddingLabelDiagnostics({
  report,
  dataset,
  onSelectLines,
}: {
  report: VectorAnalysis;
  dataset?: VectorDataset;
  onSelectLines: (lines: number[]) => void;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const profile = report.labelProfile;
  const groups = useMemo(
    () =>
      [...(profile?.groups ?? [])]
        .sort((a, b) => b.total - a.total || (a.label ?? "").localeCompare(b.label ?? ""))
        .map((row) => ({ ...row, name: row.label ?? "未分组（缺失）" })),
    [profile],
  );
  if (!profile)
    return <p className="text-muted-foreground text-xs">重新分析向量库后，可查看分组基线和同文异组诊断。</p>;
  const shown = groups.filter((group) => group.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const chartGroups = shown.slice(0, 24);
  const field = report.options?.groupField ?? "label";
  const datasetMatches = dataset?.collection.id === report.collection.id;
  function chooseGroup(label: string | null) {
    if (!datasetMatches || !dataset) return;
    onSelectLines(dataset.rows.filter((row) => vectorGroup(row, field) === label).map((row) => row.line));
  }
  return (
    <section className="space-y-4" aria-label="分组与文本诊断">
      <div className="responsive-metrics">
        <Metric label="分组标签覆盖率" metric="labelCoverage" value={profile.labeledRate} percent />
        <Metric label="近邻标签覆盖率" metric="neighborLabelCoverage" value={profile.labeledNeighborRate} percent />
        <Metric
          label={`纯度超出随机基线 · K=${report.k}`}
          metric="purityGap"
          value={profile.gap}
          help={`有效锚点 ${profile.evaluatedAnchors} 条；实测纯度 ${fmt(profile.purity)}，随机基线 ${fmt(profile.baseline)}。`}
        />
        <Metric
          label="同文异组文本数"
          metric="conflictText"
          value={profile.conflictingTexts}
          help={`涉及 ${profile.conflictingRows} 条记录；按 ${field} 判断分组。`}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs">
          分组字段 {field} · 有标签候选 {profile.labeledCandidates} 条 · 结构诊断不将 label 当作检索相关性。
        </p>
        <Button size="sm" variant="outline" onClick={() => exportVectorJson(profile, "embedding-label-profile.json")}>
          导出分组诊断
        </Button>
      </div>
      <Input
        className="max-w-sm"
        aria-label="筛选诊断分组"
        placeholder="按分组名称筛选"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(0);
        }}
      />
      {shown.length > 24 && (
        <p role="status" className="text-xs">
          图表显示当前筛选中语料最多的 24 / {shown.length} 组；下方列表和导出包含全部分组。
        </p>
      )}
      <div className="responsive-panels">
        <ChartWorkbench
          key={`size:${search}`}
          title="分组规模与抽样"
          data={chartGroups}
          help={embeddingMetricHelp("groupSize")}
          columns={[
            { key: "name", label: "分组" },
            { key: "total", label: "全库条数", series: true },
            { key: "sampled", label: "抽样条数", series: true },
            { key: "coverage", label: "抽样覆盖率" },
          ]}
          onSelect={(index) => chooseGroup(chartGroups[index].label)}
        >
          {({ data, inspect, hidden }) => (
            <CartesianChart
              data={data}
              x={{
                key: "name",
                format: (value) => String(value).slice(0, 12),
              }}
              y={{
                integer: true,
              }}
              series={[
                {
                  key: "total",
                  label: "全库条数",
                  kind: "bar",
                  color: "var(--chart-1)",
                  hidden: hidden.has("total"),
                  fill: "var(--chart-1)",
                },
                {
                  key: "sampled",
                  label: "抽样条数",
                  kind: "bar",
                  color: "var(--chart-2)",
                  hidden: hidden.has("sampled"),
                  fill: "var(--chart-2)",
                },
              ]}
              references={[]}
              onSelect={inspect}
            />
          )}
        </ChartWorkbench>
        <ChartWorkbench
          key={`purity:${search}`}
          title="各分组纯度与随机基线"
          data={chartGroups.filter((group) => group.label !== null)}
          help={embeddingMetricHelp("groupPurity")}
          columns={[
            { key: "name", label: "分组" },
            { key: "purity", label: "近邻纯度", series: true },
            { key: "baseline", label: "随机同标签基线", series: true },
            { key: "gap", label: "纯度差值" },
            { key: "anchors", label: "有效锚点数" },
          ]}
          onSelect={(index) => chooseGroup(chartGroups.filter((group) => group.label !== null)[index].label)}
        >
          {({ data, inspect, hidden }) => (
            <CartesianChart
              data={data}
              x={{
                key: "name",
                format: (value) => String(value).slice(0, 12),
              }}
              y={{
                domain: [0, 1],
                format: (value) => `${Math.round(Number(value) * 100)}%`,
              }}
              series={[
                {
                  key: "purity",
                  label: "近邻纯度",
                  kind: "line",
                  color: "var(--chart-1)",
                  hidden: hidden.has("purity"),
                  points: true,
                  width: 2,
                },
                {
                  key: "baseline",
                  label: "随机同标签基线",
                  kind: "line",
                  color: "var(--chart-2)",
                  hidden: hidden.has("baseline"),
                  points: true,
                  dash: "4 3",
                },
              ]}
              references={[]}
              onSelect={inspect}
            />
          )}
        </ChartWorkbench>
      </div>
      <Card as="details" className="p-4">
        <summary className="cursor-pointer text-sm font-medium">分组明细 · {shown.length} 组</summary>
        <DataGridScrollRegion
          label="分组邻域诊断明细滚动区域"
          focusable={shown.length > page * 50}
          className="mt-3 max-h-80"
        >
          <DataGridRecords
            unwrapped
            aria-label="分组邻域诊断明细"
            records={shown.slice(page * 50, page * 50 + 50).map((group, __gridIndex) => {
              return {
                id: String(JSON.stringify(group.label)),
                cells: [
                  <DataGridHead scope="row" className="p-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!datasetMatches}
                      onClick={() => chooseGroup(group.label)}
                    >
                      {group.name}
                    </Button>
                  </DataGridHead>,
                  <DataGridCell>{group.total}</DataGridCell>,
                  <DataGridCell>{group.sampled}</DataGridCell>,
                  <DataGridCell>{(group.coverage * 100).toFixed(1)}%</DataGridCell>,
                  <DataGridCell>{group.anchors}</DataGridCell>,
                  <DataGridCell>{fmt(group.purity)}</DataGridCell>,
                  <DataGridCell>{fmt(group.baseline)}</DataGridCell>,
                  <DataGridCell>{fmt(group.gap)}</DataGridCell>,
                  <DataGridCell>{fmt(group.density)}</DataGridCell>,
                  <DataGridCell>{fmt(group.entropy)}</DataGridCell>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
              };
            })}
            header={
              <>
                <DataGridColumns
                  labels={[
                    "分组",
                    <MetricHeading metric="count">全库条数</MetricHeading>,
                    <MetricHeading metric="sampleCount">抽样条数</MetricHeading>,
                    <MetricHeading metric="sampleCoverage">抽样覆盖率</MetricHeading>,
                    <MetricHeading metric="evaluatedAnchors">有效锚点</MetricHeading>,
                    <MetricHeading metric="purity">纯度</MetricHeading>,
                    <MetricHeading metric="purityBaseline">随机基线</MetricHeading>,
                    <MetricHeading metric="purityGap">差值</MetricHeading>,
                    <MetricHeading metric="density">密度</MetricHeading>,
                    <MetricHeading metric="entropy">标签熵</MetricHeading>,
                  ]}
                />
              </>
            }
          />
        </DataGridScrollRegion>
        {shown.length > 50 && (
          <div className="mt-2 flex items-center gap-2 text-xs">
            <Button
              ref={previousRef}
              size="sm"
              variant="outline"
              disabled={!page}
              onClick={(e) => navigate("previous", e.currentTarget, () => setPage((value) => value - 1))}
            >
              上一页
            </Button>
            {page + 1} / {Math.ceil(shown.length / 50)}
            <Button
              ref={nextRef}
              size="sm"
              variant="outline"
              disabled={(page + 1) * 50 >= shown.length}
              onClick={(e) => navigate("next", e.currentTarget, () => setPage((value) => value + 1))}
            >
              下一页
            </Button>
          </div>
        )}
      </Card>
      {profile.conflictingRows > 0 && (
        <Card as="details" open className="p-4">
          <summary className="cursor-pointer text-sm font-medium">
            同文异组复核 · {profile.conflictingRows} 条记录
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            按全库原文精确匹配；展示前 {profile.conflicts.length} 条，文字预览最多 180 字符。点击记录可定位原文。
          </p>
          <DataGridScrollRegion
            label="同文异组记录列表滚动区域"
            focusable={profile.conflicts.length > 0}
            className="mt-3 max-h-72 space-y-2"
          >
            <ul className="space-y-2">
              {profile.conflicts.map((row) => (
                <li key={row.line}>
                  <Button
                    size="bare"
                    variant="ghost"
                    disabled={!datasetMatches}
                    onClick={() => onSelectLines([row.line])}
                    className="block w-full rounded border p-3 text-left text-xs"
                  >
                    <span className="text-muted-foreground">
                      {row.id ?? `源行 ${row.line}`} · {row.label ?? "未分组"}
                    </span>
                    <span className="mt-1 block break-words">{row.text}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </DataGridScrollRegion>
        </Card>
      )}
    </section>
  );
}
