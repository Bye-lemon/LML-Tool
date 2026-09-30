import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  TableColumns,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableScrollRegion,
} from "@/components/ui/table";
import { exportVectorJson, vectorGroup, type VectorAnalysis, type VectorDataset } from "@/lib/nlp-vector-lab";
import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { ChartWorkbench } from "./ChartWorkbench";
import { Metric } from "./VectorMetric";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

const fmt = (value: number | null) => (value == null ? "不适用" : value.toFixed(4));
const tooltip = { background: "var(--popover)", border: "1px solid var(--border)", color: "var(--popover-foreground)" };
const tick = { fill: "var(--muted-foreground)", fontSize: 11 };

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
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} onClick={inspect} margin={{ left: -18, right: 12, top: 8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" tick={tick} tickFormatter={(value) => String(value).slice(0, 12)} />
                <YAxis tick={tick} allowDecimals={false} />
                <Tooltip contentStyle={tooltip} />
                <Bar
                  dataKey="total"
                  name="全库条数"
                  hide={hidden.has("total")}
                  fill="var(--chart-1)"
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="sampled"
                  name="抽样条数"
                  hide={hidden.has("sampled")}
                  fill="var(--chart-2)"
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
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
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} onClick={inspect} margin={{ left: -18, right: 12, top: 8 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis dataKey="name" tick={tick} tickFormatter={(value) => String(value).slice(0, 12)} />
                <YAxis domain={[0, 1]} tick={tick} tickFormatter={(value) => `${Math.round(Number(value) * 100)}%`} />
                <Tooltip contentStyle={tooltip} />
                <Line
                  dataKey="purity"
                  name="近邻纯度"
                  hide={hidden.has("purity")}
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="baseline"
                  name="随机同标签基线"
                  hide={hidden.has("baseline")}
                  stroke="var(--chart-2)"
                  strokeDasharray="4 3"
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </ChartWorkbench>
      </div>
      <details className="bg-card rounded-xl border p-4">
        <summary className="cursor-pointer text-sm font-medium">分组明细 · {shown.length} 组</summary>
        <TableScrollRegion
          label="分组邻域诊断明细滚动区域"
          focusable={shown.length > page * 50}
          className="mt-3 max-h-80"
        >
          <Table unwrapped aria-label="分组邻域诊断明细">
            <TableColumns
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
            <TableBody>
              {shown.slice(page * 50, page * 50 + 50).map((group) => (
                <TableRow key={JSON.stringify(group.label)}>
                  <TableHead scope="row" className="p-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!datasetMatches}
                      onClick={() => chooseGroup(group.label)}
                    >
                      {group.name}
                    </Button>
                  </TableHead>
                  <TableCell>{group.total}</TableCell>
                  <TableCell>{group.sampled}</TableCell>
                  <TableCell>{(group.coverage * 100).toFixed(1)}%</TableCell>
                  <TableCell>{group.anchors}</TableCell>
                  <TableCell>{fmt(group.purity)}</TableCell>
                  <TableCell>{fmt(group.baseline)}</TableCell>
                  <TableCell>{fmt(group.gap)}</TableCell>
                  <TableCell>{fmt(group.density)}</TableCell>
                  <TableCell>{fmt(group.entropy)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScrollRegion>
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
      </details>
      {profile.conflictingRows > 0 && (
        <details open className="bg-card rounded-xl border p-4">
          <summary className="cursor-pointer text-sm font-medium">
            同文异组复核 · {profile.conflictingRows} 条记录
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            按全库原文精确匹配；展示前 {profile.conflicts.length} 条，文字预览最多 180 字符。点击记录可定位原文。
          </p>
          <TableScrollRegion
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
          </TableScrollRegion>
        </details>
      )}
    </section>
  );
}
