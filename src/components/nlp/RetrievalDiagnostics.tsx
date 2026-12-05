import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridColumns,
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { diagnosticRows, explanationLength, rrfParts } from "@/lib/nlp-retrieval-diagnostics";
import {
  STRATEGY_NAMES,
  type ExplorationQuery,
  type ExplorationDocument,
  type RetrievalResult,
  type RetrievalStrategy,
} from "@/lib/nlp-retrieval-explorer";
const fmt = (n: number | null | undefined) => (n == null ? "—" : n.toFixed(4));
export function RetrievalDiagnostics({
  query,
  baseline,
  strategies,
  topK,
  rrfConstant,
  documents,
}: {
  query: ExplorationQuery;
  baseline: RetrievalResult;
  strategies: RetrievalStrategy[];
  topK: number;
  rrfConstant: number;
  documents: ExplorationDocument[];
}) {
  const [left, setLeft] = useState(""),
    [right, setRight] = useState("");
  const rows = diagnosticRows(query, strategies, topK, baseline);
  const ids = [
    ...new Set(
      [query.result, baseline, ...Object.values(query.variants ?? {})].flatMap((r) => r.hits.map((h) => h.id)),
    ),
  ];
  const [visible, setVisible] = useState(100);
  const a = ids.includes(left) ? left : ids[0],
    b = ids.includes(right) ? right : ids[1];
  const pair = [a, b].map((id) => ({
    id,
    hit: query.result.hits.find((h) => h.id === id),
    doc: documents.find((d) => d.id === id),
  }));
  const terms = [...new Set(pair.flatMap((p) => p.hit?.terms.map((t) => t.term) ?? []))];
  return (
    <details open className="space-y-3 rounded-xl border p-3">
      <summary className="cursor-pointer text-sm font-medium">排名差异与文档对照</summary>
      <p className="text-muted-foreground text-xs">
        独有命中和共同漏检以当前 Top-{topK} 为界；共同漏检只覆盖已标正例。名次差 = BM25 名次 − Dense 名次，正数表示
        Dense 排得更靠前；缺席时不推算名次。
      </p>
      <DataGridScrollRegion label="三路排名差异，可键盘滚动" className="max-h-64" focusable={rows.length > 0}>
        <DataGridRecords
          unwrapped
          aria-label="三路排名差异"
          records={rows
            .filter((r) => r.membership.length || r.missed)
            .slice(0, visible)
            .map((row, __gridIndex) => {
              return {
                id: String(row.id),
                cells: [
                  <DataGridHead scope="row" className="h-auto font-normal">
                    {row.id}
                  </DataGridHead>,
                  ...strategies.map((s) => <DataGridCell key={s}>{row.hit?.[`${s}Rank`] ?? "—"}</DataGridCell>),
                  strategies.length > 1 && (
                    <DataGridCell>{row.gap == null ? "—" : row.gap > 0 ? `+${row.gap}` : row.gap}</DataGridCell>
                  ),
                  <DataGridCell>
                    {row.reasons.filter((r) => !r.includes("未标注")).join(" · ") || "共同命中"}
                  </DataGridCell>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
              };
            })}
          header={
            <>
              <DataGridHeader>
                <DataGridRow>
                  <DataGridHead scope="col">文档</DataGridHead>
                  {strategies.map((s) => (
                    <DataGridHead scope="col" key={s}>
                      {STRATEGY_NAMES[s]}
                    </DataGridHead>
                  ))}
                  {strategies.length > 1 && (
                    <DataGridHead scope="col">
                      <MetricHeading metric="rankGap">名次差</MetricHeading>
                    </DataGridHead>
                  )}
                  <DataGridHead scope="col">诊断</DataGridHead>
                </DataGridRow>
              </DataGridHeader>
            </>
          }
        />
      </DataGridScrollRegion>
      {rows.filter((r) => r.membership.length || r.missed).length > visible && (
        <Button variant="outline" size="sm" onClick={() => setVisible((n) => n + 100)}>
          继续显示排名差异（当前 {visible} 条）
        </Button>
      )}
      <div className="responsive-panels">
        {pair.map((p, i) => (
          <label key={i} className="space-y-2 text-xs">
            文档 {i === 0 ? "A" : "B"}
            <NativeSelect
              aria-label={`对照文档 ${i === 0 ? "A" : "B"}`}
              value={p.id ?? ""}
              onChange={(e) => (i === 0 ? setLeft : setRight)(e.target.value)}
            >
              <NativeSelectOption value="">选择文档</NativeSelectOption>
              {ids.map((id) => (
                <NativeSelectOption key={id} value={id}>
                  {id}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <pre className="max-h-40 overflow-auto rounded-md border p-2 whitespace-pre-wrap">
              {p.hit?.text ?? p.doc?.text ?? "无可对照文档"}
            </pre>
          </label>
        ))}
      </div>
      <DataGridScrollRegion label="文档评分对照，可横向滚动" axis="horizontal">
        <DataGridRecords
          unwrapped
          aria-label="文档评分对照"
          records={(
            [
              ["实际词项数", (i: number) => pair[i].hit?.documentLength, "documentLength"],
              ["评分文档长度", (i: number) => explanationLength(pair[i].hit), "documentLength"],
              ["BM25 分数", (i: number) => pair[i].hit?.bm25Score, "bm25"],
              ["Dense 余弦", (i: number) => pair[i].hit?.denseScore, "dense"],
              [
                "RRF · BM25 贡献",
                (i: number) =>
                  strategies.includes("hybrid") && pair[i].hit ? rrfParts(pair[i].hit, rrfConstant).bm25 : null,
                "rrf",
              ],
              [
                "RRF · Dense 贡献",
                (i: number) =>
                  strategies.includes("hybrid") && pair[i].hit ? rrfParts(pair[i].hit, rrfConstant).dense : null,
                "rrf",
              ],
            ] as const
          ).map(([label, get, metric], __gridIndex) => {
            return {
              id: String(label),
              cells: [
                <DataGridHead scope="row" className="h-auto font-normal">
                  <MetricHeading metric={metric}>{label}</MetricHeading>
                </DataGridHead>,
                <DataGridCell>{fmt(get(0))}</DataGridCell>,
                <DataGridCell>{fmt(get(1))}</DataGridCell>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
            };
          })}
          header={
            <>
              <DataGridHeader>
                <DataGridRow>
                  <DataGridHead scope="col">证据</DataGridHead>
                  <DataGridHead scope="col">A · {a ?? "—"}</DataGridHead>
                  <DataGridHead scope="col">B · {b ?? "—"}</DataGridHead>
                </DataGridRow>
              </DataGridHeader>
            </>
          }
        />
      </DataGridScrollRegion>
      <DataGridScrollRegion label="逐词贡献对照，可横向滚动" axis="horizontal" focusable={terms.length > 0}>
        <DataGridRecords
          unwrapped
          aria-label="逐词贡献对照"
          records={terms.map((term, __gridIndex) => {
            return {
              id: String(term),
              cells: [
                <DataGridHead scope="row" className="h-auto font-normal">
                  {term}
                </DataGridHead>,
                ...pair.map((p, i) => {
                  const contribution = p.hit?.terms.find((t) => t.term === term);
                  return (
                    <DataGridCell key={i}>
                      {p.hit?.explanation ? `${contribution?.frequency ?? 0} / ${fmt(contribution?.score ?? 0)}` : "—"}
                    </DataGridCell>
                  );
                }),
              ],
              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
            };
          })}
          header={
            <>
              <DataGridColumns labels={["词项", "A 词频 / 贡献", "B 词频 / 贡献"]} />
            </>
          }
        />
      </DataGridScrollRegion>
      <p className="text-muted-foreground text-xs">
        评分长度沿用 Tantivy 压缩长度，全库平均长度 {fmt(query.result.averageLength)}
        ；切换参数可观察同一文档的词频贡献和排名变化。Dense 仅提供相似度证据，不据此解释模型语义理解。
      </p>
    </details>
  );
}
