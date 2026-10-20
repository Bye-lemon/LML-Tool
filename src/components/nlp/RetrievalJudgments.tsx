import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { MetricHeading } from "./EmbeddingMetricHelp";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridColumns,
  DataGridCell,
  DataGridHead,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { coverage, diagnosticRows } from "@/lib/nlp-retrieval-diagnostics";
import {
  STRATEGY_NAMES,
  type ExplorationQuery,
  type ExplorationDocument,
  type RetrievalResult,
  type RetrievalStrategy,
} from "@/lib/nlp-retrieval-explorer";
export function RetrievalJudgments({
  query,
  baseline,
  documents,
  strategies,
  topK,
  locked,
  onJudge,
}: {
  query: ExplorationQuery;
  baseline: RetrievalResult;
  documents: ExplorationDocument[];
  strategies: RetrievalStrategy[];
  topK: number;
  locked: boolean;
  onJudge: (id: string, grade: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [visible, setVisible] = useState(100);
  const documentMap = new Map(documents.map((d) => [d.id, d]));
  const rows = diagnosticRows(query, strategies, topK, baseline),
    stats = coverage(query, strategies, topK);
  const unjudged = rows.filter((r) => !r.judged).length;
  const found = search.trim()
    ? documents.filter((d) => `${d.id}\n${d.text}`.toLowerCase().includes(search.trim().toLowerCase()))
    : [];
  const select = (id: string, label: string) => (
    <NativeSelect
      aria-label={label}
      value={Object.hasOwn(query.relevance, id) ? query.relevance[id] : ""}
      disabled={locked}
      onChange={(e) => onJudge(id, e.target.value)}
    >
      <NativeSelectOption value="">未标注</NativeSelectOption>
      {[0, 1, 2, 3].map((grade) => (
        <NativeSelectOption key={grade} value={grade}>
          {grade} · {["不相关", "部分相关", "相关", "高度相关"][grade]}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
  return (
    <details open className="space-y-3 rounded-xl border p-3">
      <summary className="cursor-pointer text-sm">联合候选补标 · {unjudged} 条未标注</summary>
      <DataGridScrollRegion label="Top-K 标注覆盖，可横向滚动" axis="horizontal" focusable={stats.length > 0}>
        <DataGridRecords
          unwrapped
          aria-label="Top-K 标注覆盖"
          records={stats.map((s, __gridIndex) => {
            return {
              id: String(s.strategy),
              cells: [
                <DataGridHead scope="row" className="h-auto font-normal">
                  {STRATEGY_NAMES[s.strategy]}
                </DataGridHead>,
                <DataGridCell>
                  {s.judged}/{s.retrieved}
                </DataGridCell>,
                <DataGridCell>{s.rate == null ? "无命中" : `${(s.rate * 100).toFixed(0)}%`}</DataGridCell>,
                <DataGridCell>{s.unjudged}</DataGridCell>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
            };
          })}
          header={
            <>
              <DataGridColumns
                labels={[
                  "当前策略",
                  "已标注 / 返回",
                  <MetricHeading metric="judgmentCoverage">覆盖率</MetricHeading>,
                  "未标注",
                ]}
              />
            </>
          }
        />
      </DataGridScrollRegion>
      <p className="text-muted-foreground text-xs">
        覆盖率分母是实际返回的 Top-K 文档数，0 分也算已标注。候选池包含所有参数组的
        Top-K；未标注优先，再按最高名次排序，同名次优先策略独有和参数新入选文档。标注在当前 Query 的各参数组共享。
      </p>
      <DataGridScrollRegion label="优先补标列表，可键盘滚动" className="max-h-80" focusable={rows.length > 0}>
        <DataGridRecords
          unwrapped
          aria-label="优先补标列表"
          records={rows.slice(0, visible).map((row, __gridIndex) => {
            return {
              id: String(row.id),
              cells: [
                <DataGridHead scope="row" className="h-auto font-normal">
                  <details>
                    <summary className="cursor-pointer text-xs">{row.id}</summary>
                    <p className="max-w-md text-xs whitespace-pre-wrap">
                      {documentMap.get(row.id)?.text ?? row.hit?.text ?? "未保留原文"}
                    </p>
                  </details>
                </DataGridHead>,
                <DataGridCell className="text-xs">
                  {row.reasons.join(" · ") || (row.judged ? "已标注" : "待补标")}
                </DataGridCell>,
                <DataGridCell>{select(row.id, `标注 ${row.id}`)}</DataGridCell>,
              ],
              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
            };
          })}
          header={
            <>
              <DataGridColumns labels={["文档", "补标依据", "相关性"]} />
            </>
          }
        />
      </DataGridScrollRegion>
      {rows.length > visible && (
        <Button variant="outline" size="sm" onClick={() => setVisible((n) => n + 100)}>
          继续显示补标列表（{visible}/{rows.length}）
        </Button>
      )}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm">从当前语料补充标注</summary>
        <Input
          aria-label="查找补标文档"
          className="mt-3"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="文档 ID 或文本关键词"
        />
        <p className="text-muted-foreground mt-2 text-xs">
          只搜索本次运行的筛选范围，可标注未被任何策略召回的文档。
          {search.trim() && `找到 ${found.length} 条，最多显示前 20 条，请缩小关键词定位。`}
        </p>
        {found.slice(0, 20).map((doc) => (
          <div key={doc.id} className="mt-3 space-y-2 rounded-md border p-2">
            <p className="text-xs">
              {doc.id} · 源行 {doc.line}
            </p>
            <p className="max-h-32 overflow-auto text-xs whitespace-pre-wrap">{doc.text}</p>
            {select(doc.id, `语料标注 ${doc.id}`)}
          </div>
        ))}
      </details>
    </details>
  );
}
