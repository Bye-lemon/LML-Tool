import { EmbeddingMetricHelp, MetricHeading } from "./EmbeddingMetricHelp";
import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import { ChartWorkbenchFrame } from "./ChartWorkbench";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  TableColumns,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableScrollRegion,
} from "@/components/ui/table";
import { sensitivity, parameterSets } from "@/lib/nlp-retrieval-diagnostics";
import { STRATEGY_NAMES, type ExplorationReport, type RetrievalStrategy } from "@/lib/nlp-retrieval-explorer";

export function RetrievalSensitivity({
  report,
  strategies,
  category,
  active,
  onSelect,
  onQuery,
}: {
  report: ExplorationReport;
  strategies: RetrievalStrategy[];
  category: string;
  active: string;
  onSelect: (id: string) => void;
  onQuery: (id: string) => void;
}) {
  const [strategy, setStrategy] = useState<RetrievalStrategy>("bm25");
  const [metric, setMetric] = useState("ndcg");
  const activeStrategy = strategies.includes(strategy) ? strategy : strategies[0];
  const data = sensitivity(report, activeStrategy, category),
    sets = parameterSets(report);
  const chosen = data.find((d) => d.set.id === active) ?? data[0];
  const hasLabels = data.some((d) => d.summary.evaluated > 0);
  const displayMetric = hasLabels ? metric : "overlap";
  const ks = [...new Set(sets.map((s) => s.bm25.k1))].sort((a, b) => a - b);
  const bs = [...new Set(sets.map((s) => s.bm25.b))].sort((a, b) => a - b);
  const value = (d: typeof chosen) =>
    displayMetric === "overlap" ? d.overlap : d.summary[displayMetric as "ndcg" | "recall" | "mrr"];
  const shades = ["bg-muted/30", "bg-primary/10", "bg-primary/20", "bg-primary/30", "bg-primary/40"];
  if (sets.length < 2) return null;
  return (
    <ChartWorkbenchFrame
      title={`当前批次参数敏感性 · ${sets.length} 组`}
      help={embeddingMetricHelp("sensitivity", "热力图固定当前 RRF；点击格子联动当前结果与受影响 Query。")}
    >
      {(expanded) => (
        <div className={`space-y-3 ${expanded ? "[&_td]:p-4 [&_th]:p-4" : ""}`}>
          <div className="flex flex-wrap gap-3">
            <label className="space-y-1 text-xs">
              敏感性策略
              <NativeSelect
                aria-label="敏感性策略"
                value={activeStrategy}
                onChange={(e) => setStrategy(e.target.value as RetrievalStrategy)}
              >
                {strategies.map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {STRATEGY_NAMES[s]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-xs">
              热力图指标
              <NativeSelect aria-label="热力图指标" value={displayMetric} onChange={(e) => setMetric(e.target.value)}>
                <NativeSelectOption value="overlap">Top-K 集合重合度</NativeSelectOption>
                {hasLabels && (
                  <>
                    <NativeSelectOption value="ndcg">nDCG@K</NativeSelectOption>
                    <NativeSelectOption value="recall">Recall@K</NativeSelectOption>
                    <NativeSelectOption value="mrr">MRR@K</NativeSelectOption>
                  </>
                )}
              </NativeSelect>
            </label>
            <EmbeddingMetricHelp
              metric={
                displayMetric === "overlap"
                  ? "overlap"
                  : displayMetric === "recall"
                    ? "recall"
                    : displayMetric === "mrr"
                      ? "mrr"
                      : "ndcg"
              }
              label="热力图所选指标"
            />
          </div>
          <p className="text-muted-foreground text-xs">
            基线 k1={sets[0].bm25.k1}、b={sets[0].bm25.b}、RRF={sets[0].rrfConstant}。热力图固定当前 RRF=
            {chosen.set.rrfConstant}，颜色越深数值越高；点击格子切换当前结果。
          </p>
          {!hasLabels && (
            <p className="text-muted-foreground text-xs">本类别没有正例标注，仅展示排名稳定性；重合度不代表相关性。</p>
          )}
          <TableScrollRegion label="BM25 参数热力图，可横向滚动" axis="horizontal">
            <Table unwrapped aria-label="BM25 参数热力图">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">k1 / b</TableHead>
                  {bs.map((b) => (
                    <TableHead scope="col" key={b}>
                      {b}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {ks.map((k1) => (
                  <TableRow key={k1}>
                    <TableHead scope="row">{k1}</TableHead>
                    {bs.map((b) => {
                      const item = data.find(
                        (d) =>
                          d.set.bm25.k1 === k1 && d.set.bm25.b === b && d.set.rrfConstant === chosen.set.rrfConstant,
                      );
                      const score = item ? value(item) : null;
                      return (
                        <TableCell key={b}>
                          {item ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`参数 k1=${k1} b=${b} RRF=${item.set.rrfConstant}`}
                              aria-pressed={item.set.id === chosen.set.id}
                              className={`w-full ${shades[score == null ? 0 : Math.min(4, Math.floor(score * 4))]} ${item.set.id === chosen.set.id ? "ring-ring ring-2" : ""}`}
                              onClick={() => onSelect(item.set.id)}
                            >
                              {score == null ? "—" : score.toFixed(3)}
                            </Button>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScrollRegion>
          <p className="text-muted-foreground text-xs">
            当前参数影响 {chosen.changed}/{chosen.details.length} 条 Query 的 Top-K 顺序；集合重合度{" "}
            {chosen.overlap == null ? "—" : chosen.overlap.toFixed(3)}。重合度按交并比计算，双方均无命中记为 1（
            {chosen.empty} 条）。指标仅适用于本批次标注。
          </p>
          <TableScrollRegion
            label="参数变化 Query，可键盘滚动"
            className="max-h-60"
            focusable={chosen.details.some((d) => d.changed)}
          >
            <Table unwrapped aria-label="参数变化 Query">
              <TableColumns labels={["受影响 Query", "新入选", <MetricHeading metric="ndcg">Δ nDCG</MetricHeading>]} />
              <TableBody>
                {chosen.details
                  .filter((d) => d.changed)
                  .map((d) => (
                    <TableRow key={d.id}>
                      <TableHead scope="row" className="h-auto font-normal">
                        <Button variant="ghost" size="sm" onClick={() => onQuery(d.id)}>
                          {d.id} · {d.text.slice(0, 48)}
                        </Button>
                      </TableHead>
                      <TableCell>{d.entrants.length}</TableCell>
                      <TableCell>{d.deltaNdcg == null ? "—" : d.deltaNdcg.toFixed(3)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </TableScrollRegion>
        </div>
      )}
    </ChartWorkbenchFrame>
  );
}
