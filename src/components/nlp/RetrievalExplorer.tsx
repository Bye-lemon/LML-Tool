import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { EmbeddingMetricHelp, MetricHeading } from "./EmbeddingMetricHelp";
import { InputTemplateHelp } from "@/components/nlp/InputTemplateHelp";
import { useEffect, useState } from "react";
import { createStore, useSelector } from "@tanstack/react-store";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  DataGridColumns,
  DataGridRow,
  DataGridCell,
  DataGridHead,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { useEmbeddingOwner } from "@/lib/nlp-embedding-models";
import { encodeEmbeddingBatch } from "@/lib/nlp-embedding-batch";
import {
  runEmbeddingLabTask,
  useEmbeddingLabTask,
  labTaskProgress,
  cancelEmbeddingLabTask,
} from "@/lib/nlp-embedding-experiments";
import { exportVectorJson, exportVectorText, parseVectorCorpus, type VectorCollection } from "@/lib/nlp-vector-lab";
import { parseEvaluationQueries, documentKey } from "@/lib/nlp-retrieval-evaluation";
import { readVectorPages } from "@/lib/vector-pages";
import { useNlpResource } from "@/lib/nlp-resources";
import { parameterGrid, parameterSets, variantResult, diagnosticExport } from "@/lib/nlp-retrieval-diagnostics";
import { RetrievalSensitivity } from "./RetrievalSensitivity";
import { RetrievalDiagnostics } from "./RetrievalDiagnostics";
import { RetrievalJudgments } from "./RetrievalJudgments";
import {
  exploreRetrieval,
  rankedHits,
  scoreExploration,
  explorationSummary,
  parseExplorationQueries,
  STRATEGY_NAMES,
  RETRIEVAL_STRATEGIES,
  type RetrievalRequest,
  type ExplorationReport,
  type ExplorationQuery,
} from "@/lib/nlp-retrieval-explorer";

// Only the current exploration is retained in memory, including when switching tabs.
// No experiment journal, historical comparison, or saved run list.
const initialSession = () => ({
  source: "collection" as "collection" | "text",
  collectionId: "",
  corpus: "",
  corpusFormat: "lines" as "lines" | "jsonl",
  input: "",
  format: "single" as "single" | "lines" | "jsonl",
  dense: true,
  topK: "10",
  candidateK: "50",
  rrf: "60",
  k1: "1.2",
  b: "0.75",
  grid: false,
  gridK1: "",
  gridB: "",
  lowercase: true,
  stopWords: "",
  dictionary: "",
  label: "",
  allowTruncation: false,
  report: null as ExplorationReport | null,
});
const sessionStore = createStore(initialSession());
export function resetRetrievalExploration() {
  sessionStore.setState(initialSession);
}
function update(patch: Partial<ReturnType<typeof initialSession>>) {
  sessionStore.setState((previous) => ({ ...previous, ...patch }));
}
const number = (value: number | null | undefined, digits = 4) => (value == null ? "—" : value.toFixed(digits));
const words = (text: string) => [...new Set(text.split(/\s+/u).filter(Boolean))];
const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";

export function RetrievalExplorer({
  collections,
  onLocate,
  queryText,
  onQueryChange,
  executionDevice = "CPU",
}: {
  collections: VectorCollection[];
  onLocate: (collectionId: string, line: number) => void;
  queryText?: string;
  onQueryChange?: (text: string) => void;
  executionDevice?: "CPU" | "GPU";
}) {
  const state = useSelector(sessionStore, (session) => session);
  const task = useEmbeddingLabTask();
  const owner = useEmbeddingOwner();
  const locked = task.running || !!owner;
  const [error, setError] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [category, setCategory] = useState("");
  const [variant, setVariant] = useState("");
  const [activeDocument, setActiveDocument] = useState("");
  const collectionId = state.collectionId || collections[0]?.id || "";
  const collection = collections.find((c) => c.id === collectionId);
  const { report } = state;
  const inputKey = JSON.stringify({ ...state, report: undefined, collectionId });
  const stale = !!report && report.inputKey !== inputKey;
  const strategies = report?.config.model ? RETRIEVAL_STRATEGIES : ["bm25" as const];
  const categories = [...new Set(report?.queries.map((q) => q.category || "未分类") ?? [])];
  const sets = report ? parameterSets(report) : [];
  const variants = sets.map((set) => set.id);
  const activeVariant = variants.includes(variant) ? variant : variants[0];
  const queries =
    report?.queries
      .filter((q) => !category || (q.category || "未分类") === category)
      .map((q) => ({ ...q, result: variantResult(q, activeVariant) })) ?? [];
  const selected = queries.find((q) => q.id === activeQuery) ?? queries[0];
  const selectedHit = selected?.result.hits.find((hit) => hit.id === activeDocument);
  const summaries = explorationSummary(queries, strategies, report?.config.topK ?? 10);
  const changes = strategies
    .filter((s) => s !== "bm25")
    .map((strategy) => {
      let won = 0,
        tied = 0,
        lost = 0;
      for (const q of queries) {
        const base = scoreExploration(q, "bm25", report!.config.topK);
        const other = scoreExploration(q, strategy, report!.config.topK);
        if (base && other) {
          if (Math.abs(other.ndcg - base.ndcg) < 1e-9) tied++;
          else if (other.ndcg > base.ndcg) won++;
          else lost++;
        }
      }
      return { strategy, won, tied, lost };
    });
  useEffect(() => {
    if (queryText !== undefined && queryText !== sessionStore.get().input) update({ input: queryText });
  }, [queryText]);
  const setInput = (input: string) => {
    update({ input });
    onQueryChange?.(input);
  };
  useNlpResource({
    source: "当前检索探索",
    kind: "json",
    filename: "retrieval-exploration.json",
    enabled: !!report,
    getText: () => JSON.stringify(report, null, 2),
  });
  useNlpResource({ source: "当前检索选中文本", enabled: !!selectedHit, getText: () => selectedHit?.text ?? "" });
  useNlpResource({ source: "检索 Query", enabled: !!state.input, getText: () => state.input });
  async function importFile(file: File, target: "query" | "corpus") {
    if (locked) return;
    try {
      const limit = target === "query" ? 2 * 1024 * 1024 : 8 * 1024 * 1024;
      if (file.size > limit) throw new Error(`文件最多 ${limit / 1048576} MiB。`);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const format = file.name.toLowerCase().endsWith(".jsonl") ? "jsonl" : "lines";
      if (target === "query") {
        parseEvaluationQueries(text, format);
        update({ input: text, format });
        onQueryChange?.(text);
      } else {
        parseVectorCorpus(text, format);
        update({ corpus: text, corpusFormat: format });
      }
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  function run() {
    setError("");
    try {
      const topK = Number(state.topK),
        candidateK = Number(state.candidateK),
        rrfConstant = Number(state.rrf.trim().split(/[,，\s]+/u)[0]);
      const constants = [
        ...new Set(
          state.rrf
            .trim()
            .split(/[,，\s]+/u)
            .map(Number),
        ),
      ];
      if (
        !Number.isInteger(topK) ||
        topK < 1 ||
        topK > 100 ||
        !Number.isInteger(candidateK) ||
        candidateK < topK ||
        candidateK > 1000 ||
        !Number.isInteger(rrfConstant) ||
        rrfConstant < 1 ||
        rrfConstant > 1000 ||
        constants.length > 6 ||
        constants.some((v) => !Number.isInteger(v) || v < 1 || v > 1000)
      )
        throw new Error("Top-K 为 1–100；候选数为 Top-K–1000；RRF 常数为 1–1000，最多 6 个。");
      const inputQueries = parseExplorationQueries(state.input, state.format, parseEvaluationQueries);
      const bm25 = { k1: Number(state.k1), b: Number(state.b) };
      if (
        !state.k1.trim() ||
        !state.b.trim() ||
        !Number.isFinite(bm25.k1) ||
        bm25.k1 < 0 ||
        bm25.k1 > 100 ||
        !Number.isFinite(bm25.b) ||
        bm25.b < 0 ||
        bm25.b > 1
      ) {
        throw new Error("BM25 k1 为 0–100 的有限数值，b 为 0–1 的有限数值。");
      }
      const useDense = state.source === "collection" && state.dense;
      const plannedSets = parameterGrid(
        bm25,
        useDense ? constants : [rrfConstant],
        state.grid,
        state.gridK1,
        state.gridB,
      );
      if (state.source === "collection" && !collection) throw new Error("请选择本地语料库。");
      const documents =
        state.source === "text"
          ? parseVectorCorpus(state.corpus, state.corpusFormat).rows.map((row) => ({
              line: row.line,
              text: row.text,
              label: row.label,
              id: row.id ?? null,
            }))
          : null;
      const config: ExplorationReport["config"] = {
        collectionId: state.source === "collection" ? collectionId : null,
        model: useDense ? collection!.model : null,
        revision: null,
        fingerprint: null,
        topK,
        candidateK,
        rrfConstant,
        bm25,
        filter: state.label ? { field: "label", value: state.label } : null,
        lexical: { lowercase: state.lowercase, stopWords: words(state.stopWords), dictionary: words(state.dictionary) },
      };
      const captured = {
        inputKey,
        config,
        documents,
        inputQueries,
        plannedSets,
        allowTruncation: state.allowTruncation,
        source: state.source === "collection" ? collection!.name : "临时语料",
        nativeBackend:
          !!collection?.embeddingConfig?.protocol &&
          typeof collection.embeddingConfig.protocol === "object" &&
          "backend" in collection.embeddingConfig.protocol,
      };
      void runEmbeddingLabTask(async (signal) => {
        // Validate the complete judgment pool, including relevant documents not retrieved by any strategy.
        const data = captured.config.collectionId ? await readVectorPages(captured.config.collectionId, signal) : null;
        const docs = data?.rows ?? documents!;
        const ids = new Set(docs.map((row) => documentKey({ ...row, id: row.id ?? undefined })));
        if (ids.size !== docs.length) throw new Error("语料文档 ID 重复，无法对齐结果。");
        const eligible = new Set(
          docs
            .filter((row) => !captured.config.filter || row.label === captured.config.filter.value)
            .map((row) => documentKey({ ...row, id: row.id ?? undefined })),
        );
        for (const q of captured.inputQueries)
          for (const id of Object.keys(q.relevance)) {
            if (!ids.has(id)) throw new Error(`Query ${q.id} 的标注文档 ${id} 不在语料中。`);
            if (!eligible.has(id)) throw new Error(`Query ${q.id} 的标注文档 ${id} 不在筛选范围内，请调整筛选或标注。`);
          }
        const completed: ExplorationQuery[] = [];
        const documentSnapshot = docs
          .filter((row) => eligible.has(documentKey({ ...row, id: row.id ?? undefined })))
          .map((row) => ({
            id: documentKey({ ...row, id: row.id ?? undefined }),
            line: row.line,
            text: row.text,
            label: row.label,
          }));
        let reportBytes = new TextEncoder().encode(JSON.stringify(documentSnapshot)).length;
        const nativeQueries =
          captured.nativeBackend && captured.config.model
            ? await encodeEmbeddingBatch(
                captured.inputQueries.map((q, index) => ({ text: q.text, index })),
                captured.config.model,
                "query",
                captured.allowTruncation,
                signal,
                labTaskProgress,
                executionDevice,
              )
            : null;
        for (const [index, q] of captured.inputQueries.entries()) {
          signal.throwIfAborted();
          labTaskProgress(
            `检索 Query ${index + 1}/${captured.inputQueries.length}`,
            index,
            captured.inputQueries.length,
          );
          const encoded = nativeQueries
            ? {
                ...nativeQueries,
                units: [nativeQueries.units[index]],
                timings: undefined,
                inferenceMs:
                  nativeQueries.units[index].inferenceMs ?? nativeQueries.inferenceMs / captured.inputQueries.length,
              }
            : captured.config.model
              ? await encodeEmbeddingBatch(
                  [{ text: q.text, index: 0 }],
                  captured.config.model,
                  "query",
                  captured.allowTruncation,
                  signal,
                  (detail) => labTaskProgress(detail, index, captured.inputQueries.length),
                  executionDevice,
                )
              : null;
          const request: RetrievalRequest = {
            ...captured.config,
            documents: captured.documents,
            query: q.text,
            vector: encoded?.units[0].vector ?? null,
            revision: encoded?.revision ?? null,
            fingerprint: encoded?.fingerprint ?? null,
          };
          const variantResults: NonNullable<ExplorationQuery["variants"]> = {};
          let result: ExplorationQuery["result"] | undefined;
          for (const [parameterIndex, set] of captured.plannedSets.entries()) {
            signal.throwIfAborted();
            labTaskProgress(
              `Query ${index + 1}/${captured.inputQueries.length} · 参数 ${parameterIndex + 1}/${captured.plannedSets.length}`,
              index * captured.plannedSets.length + parameterIndex,
              captured.inputQueries.length * captured.plannedSets.length,
            );
            const next = await exploreRetrieval({ ...request, bm25: set.bm25, rrfConstant: set.rrfConstant }, signal);
            signal.throwIfAborted();
            if (
              (result && next.corpusFingerprint !== result.corpusFingerprint) ||
              (completed[0] && completed[0].result.corpusFingerprint !== next.corpusFingerprint)
            )
              throw new Error("语料在参数探索期间发生变化，请重新运行。");
            if (next.searched !== documentSnapshot.length)
              throw new Error("筛选范围在参数探索期间发生变化，请重新运行。");
            if (!result) result = next;
            reportBytes += new TextEncoder().encode(JSON.stringify(next)).length;
            if (reportBytes > 32 * 1024 * 1024)
              throw new Error("当前结果超过 32 MiB，请减少参数、Query 或 Top-K 后重试；未保存部分结果。");
            if (captured.plannedSets.length > 1) variantResults[set.id] = next;
          }
          if (!result) throw new Error("没有可运行的参数组合。");
          // The primary result is also serialized alongside variants for compatibility.
          if (captured.plannedSets.length > 1) reportBytes += new TextEncoder().encode(JSON.stringify(result)).length;
          if (reportBytes > 32 * 1024 * 1024)
            throw new Error("当前结果超过 32 MiB，请减少参数、Query 或 Top-K 后重试；未保存部分结果。");
          completed.push({
            ...q,
            variants: captured.plannedSets.length > 1 ? variantResults : undefined,
            relevance: { ...q.relevance },
            result,
            inferenceMs: encoded?.timings?.totalMs ?? encoded?.inferenceMs ?? 0,
            queryTruncated: !!encoded && encoded.units[0].usedTokens < encoded.units[0].tokens,
          });
          captured.config.revision = encoded?.revision ?? null;
          captured.config.fingerprint = encoded?.fingerprint ?? null;
        }
        signal.throwIfAborted();
        const finished: ExplorationReport = {
          schema: "lml-retrieval-exploration",
          version: 1,
          createdAt: new Date().toISOString(),
          inputKey: captured.inputKey,
          source: captured.source,
          collectionId: captured.config.collectionId,
          config: captured.config,
          parameterSets: captured.plannedSets,
          documents: documentSnapshot,
          queries: completed,
        };
        if (new TextEncoder().encode(JSON.stringify(finished)).length > 32 * 1024 * 1024)
          throw new Error("当前结果超过 32 MiB，请减少参数、Query 或 Top-K 后重试；未保存部分结果。");
        update({ report: finished });
        setActiveQuery(completed[0].id);
        setCategory("");
        setVariant("");
        setActiveDocument("");
        labTaskProgress(`已完成 ${completed.length} 条 Query；当前结果可导出`);
      });
    } catch (e) {
      setError(String(e));
    }
  }
  function judge(id: string, grade: string) {
    if (!report || !selected || locked) return;
    if (report.documents && !report.documents.some((doc) => doc.id === id)) return;
    if (grade !== "" && (!Number.isInteger(Number(grade)) || Number(grade) < 0 || Number(grade) > 3)) return;
    const relevance = { ...selected.relevance };
    if (grade === "") delete relevance[id];
    else relevance[id] = Number(grade);
    update({
      report: { ...report, queries: report.queries.map((q) => (q.id === selected.id ? { ...q, relevance } : q)) },
    });
  }
  function exportQueries() {
    if (report)
      exportVectorText(
        report.queries
          .map((q) => JSON.stringify({ id: q.id, query: q.text, category: q.category, relevance: q.relevance }))
          .join("\n"),
        "retrieval-judgments.jsonl",
        "application/x-ndjson",
      );
  }
  return (
    <WorkbenchSplit
      storageKey="retrieval-exploration"
      label="调整检索探索输入与结果宽度"
      defaultRatio={29}
      minFirst={340}
      minSecond={440}
      className="items-start"
    >
      <section className="bg-card space-y-4 rounded-xl border p-4 xl:max-h-[calc(100dvh-14rem)] xl:overflow-y-auto">
        <label className="block space-y-1 text-xs">
          语料来源
          <NativeSelect
            aria-label="探索语料来源"
            className={selectClass}
            value={state.source}
            disabled={locked}
            onChange={(e) => update({ source: e.target.value as "collection" | "text" })}
          >
            <NativeSelectOption value="collection">本地向量库原文</NativeSelectOption>
            <NativeSelectOption value="text">临时语料 · 无需模型</NativeSelectOption>
          </NativeSelect>
        </label>
        {state.source === "collection" ? (
          <>
            <label className="block space-y-1 text-xs">
              语料库
              <NativeSelect
                aria-label="探索语料库"
                className={selectClass}
                disabled={locked}
                value={collectionId}
                onChange={(e) => update({ collectionId: e.target.value })}
              >
                {!collections.length && <NativeSelectOption value="">暂无向量库</NativeSelectOption>}
                {collections.map((c) => (
                  <NativeSelectOption key={c.id} value={c.id}>
                    {c.name} · {c.count} 条
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={state.dense}
                disabled={locked}
                onCheckedChange={(v) => update({ dense: v === true })}
              />
              同时分析 Dense 与 RRF Hybrid
            </label>
            {state.dense && (
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={state.allowTruncation}
                  disabled={locked}
                  onCheckedChange={(v) => update({ allowTruncation: v === true })}
                />
                允许 Query 超长截断
              </label>
            )}
          </>
        ) : (
          <>
            <NativeSelect
              aria-label="探索语料格式"
              className={selectClass}
              value={state.corpusFormat}
              disabled={locked}
              onChange={(e) => update({ corpusFormat: e.target.value as "lines" | "jsonl" })}
            >
              <NativeSelectOption value="lines">逐行文本</NativeSelectOption>
              <NativeSelectOption value="jsonl">JSONL · text / id / label</NativeSelectOption>
            </NativeSelect>
            <Textarea
              aria-label="探索语料"
              value={state.corpus}
              disabled={locked}
              onChange={(e) => update({ corpus: e.target.value })}
              className="min-h-28"
            />
            <FileDropzone
              label="导入探索语料"
              accessory={<InputTemplateHelp kind="corpus" label="探索语料" />}
              accept=".txt,.jsonl"
              disabled={locked}
              onFiles={(files) => void importFile(files[0], "corpus")}
              hint="UTF-8；最多 5000 条、8 MiB。"
            />
          </>
        )}
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium">Query</h2>
          <HelpTooltip label="探索 Query 输入格式">
            单条文本或最多 200 条逐行查询。JSONL 使用 query，id、category 和 relevance 可选；relevance 为文档 ID 到 0–3
            相关等级的映射。
          </HelpTooltip>
        </div>
        <NativeSelect
          aria-label="探索 Query 格式"
          className={selectClass}
          disabled={locked}
          value={state.format}
          onChange={(e) => update({ format: e.target.value as typeof state.format })}
        >
          <NativeSelectOption value="single">单条 Query</NativeSelectOption>
          <NativeSelectOption value="lines">逐行 Query</NativeSelectOption>
          <NativeSelectOption value="jsonl">JSONL · 查询与可选标注</NativeSelectOption>
        </NativeSelect>
        <Textarea
          aria-label="探索 Query"
          className="min-h-28"
          disabled={locked}
          value={state.input}
          onChange={(e) => setInput(e.target.value)}
        />
        <FileDropzone
          label="导入 Query"
          accessory={<InputTemplateHelp kind="query" label="查询" />}
          accept=".txt,.jsonl"
          disabled={locked}
          variant="button"
          onFiles={(files) => void importFile(files[0], "query")}
          hint="UTF-8；最多 200 条、2 MiB。"
        />
        <div className="responsive-metrics">
          <label className="space-y-1 text-xs">
            Top-K
            <Input
              aria-label="探索 Top-K"
              type="number"
              min={1}
              max={100}
              disabled={locked}
              value={state.topK}
              onChange={(e) => update({ topK: e.target.value })}
            />
          </label>
          <label className="space-y-1 text-xs">
            每路候选
            <Input
              aria-label="每路候选数"
              type="number"
              min={1}
              max={1000}
              disabled={locked}
              value={state.candidateK}
              onChange={(e) => update({ candidateK: e.target.value })}
            />
          </label>
          <label className="space-y-1 text-xs">
            RRF 常数
            <Input
              aria-label="RRF 常数"
              type="text"
              disabled={locked || state.source === "text" || !state.dense}
              value={state.rrf}
              onChange={(e) => update({ rrf: e.target.value })}
            />
          </label>
        </div>
        {state.source === "collection" && state.dense && (
          <p className="text-muted-foreground text-xs">
            RRF 常数可用逗号分隔，最多 6 个；当前批次复用 Query 向量，逐组检索并比较。
          </p>
        )}
        <label className="block space-y-1 text-xs">
          标签筛选（留空为全部）
          <Input
            aria-label="探索标签筛选"
            disabled={locked}
            value={state.label}
            onChange={(e) => update({ label: e.target.value })}
          />
        </label>
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">BM25 参数</h3>
            <HelpTooltip label="BM25 参数含义">
              k1 控制词频饱和，越大时重复词频的影响持续越久；0 表示只考虑是否命中。b 控制长度归一化，0 不惩罚长文档，1
              完全按相对长度归一化。默认 k1=1.2、b=0.75。
            </HelpTooltip>
          </div>
          <div className="responsive-metrics">
            <label className="space-y-1 text-xs">
              k1 · 0–100
              <Input
                aria-label="BM25 k1"
                type="number"
                min={0}
                max={100}
                step="any"
                disabled={locked}
                value={state.k1}
                onChange={(e) => update({ k1: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs">
              b · 0–1
              <Input
                aria-label="BM25 b"
                type="number"
                min={0}
                max={1}
                step="any"
                disabled={locked}
                value={state.b}
                onChange={(e) => update({ b: e.target.value })}
              />
            </label>
          </div>
        </div>
        <details className="space-y-3 rounded-lg border p-3">
          <summary className="cursor-pointer text-sm">k1 × b 参数网格</summary>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={state.grid} disabled={locked} onCheckedChange={(v) => update({ grid: v === true })} />
            启用 BM25 参数网格
          </label>
          {state.grid && (
            <>
              <label className="block space-y-1 text-xs">
                k1 取值
                <Input
                  aria-label="网格 k1 取值"
                  value={state.gridK1}
                  disabled={locked}
                  onChange={(e) => update({ gridK1: e.target.value })}
                />
              </label>
              <label className="block space-y-1 text-xs">
                b 取值
                <Input
                  aria-label="网格 b 取值"
                  value={state.gridB}
                  disabled={locked}
                  onChange={(e) => update({ gridB: e.target.value })}
                />
              </label>
              <p className="text-muted-foreground text-xs">
                逗号分隔；留空使用当前值。两轴均包含当前参数作为基线，k1 × b × RRF 合计最多 25 组；每条 Query
                只编码一次。
              </p>
            </>
          )}
        </details>
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm">词法分析设置</summary>
          <div className="mt-3 space-y-3">
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={state.lowercase}
                disabled={locked}
                onCheckedChange={(v) => update({ lowercase: v === true })}
              />
              忽略英文大小写
            </label>
            <label className="block space-y-1 text-xs">
              停用词（空白分隔）
              <Textarea
                aria-label="BM25 停用词"
                disabled={locked}
                value={state.stopWords}
                onChange={(e) => update({ stopWords: e.target.value })}
              />
            </label>
            <label className="block space-y-1 text-xs">
              中文领域词（空白分隔）
              <Textarea
                aria-label="BM25 领域词"
                disabled={locked}
                value={state.dictionary}
                onChange={(e) => update({ dictionary: e.target.value })}
              />
            </label>
            <p className="text-muted-foreground text-xs">
              中文使用 Jieba；英文标识符保留内部连字符与下划线。查询词去重，以 OR 匹配；语料统计基于全库。
            </p>
          </div>
        </details>
        {report && <p className="text-muted-foreground text-xs">再次运行将替换当前结果；需要留存请先导出。</p>}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex gap-2">
          <Button className="flex-1" disabled={locked || !isTauri()} onClick={run}>
            运行当前探索
          </Button>
          {task.running && (
            <Button variant="outline" onClick={cancelEmbeddingLabTask}>
              取消探索
            </Button>
          )}
        </div>
        {!isTauri() && <p className="text-muted-foreground text-xs">请在 Windows 桌面应用中运行本地检索。</p>}
      </section>
      <section
        className="min-w-0 space-y-4 xl:max-h-[calc(100dvh-14rem)] xl:overflow-y-auto xl:pr-1"
        aria-label="当前检索探索结果"
      >
        {!report ? (
          <p className="text-muted-foreground rounded-xl border p-6 text-sm">
            输入语料与 Query 后运行。结果仅保留当前探索，需要留存时导出。
          </p>
        ) : (
          <>
            {stale && (
              <Alert>
                <AlertDescription>输入或参数已变化；下方仍是上次执行的当前结果，请重新运行。</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">
                {report.source} · {report.queries.length} 条 Query
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => exportVectorJson(diagnosticExport(report, strategies), "retrieval-exploration.json")}
                >
                  导出当前结果
                </Button>
                <Button variant="outline" size="sm" onClick={exportQueries}>
                  导出 Query 与标注
                </Button>
              </div>
            </div>
            {variants.length > 1 && (
              <label className="flex items-center gap-2 text-xs">
                当前参数
                <NativeSelect
                  aria-label={sets.some((s) => s.id.startsWith("k1=")) ? "当前探索参数" : "当前 RRF 参数"}
                  className={selectClass}
                  value={activeVariant}
                  onChange={(e) => {
                    setVariant(e.target.value);
                    setActiveDocument("");
                  }}
                >
                  {sets.map((set) => (
                    <NativeSelectOption key={set.id} value={set.id}>
                      k1={set.bm25.k1} · b={set.bm25.b} · RRF={set.rrfConstant}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
            )}
            <label className="flex items-center gap-2 text-xs">
              查询类别
              <NativeSelect
                aria-label="查询类别"
                className={selectClass}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <NativeSelectOption value="">全部</NativeSelectOption>
                {categories.map((c) => (
                  <NativeSelectOption key={c} value={c}>
                    {c}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <RetrievalSensitivity
              report={report}
              strategies={strategies}
              category={category}
              active={activeVariant}
              onSelect={(id) => {
                setVariant(id);
                setActiveDocument("");
              }}
              onQuery={(id) => {
                setActiveQuery(id);
                setActiveDocument("");
              }}
            />
            <DataGridScrollRegion
              label="检索策略汇总，可横向滚动"
              axis="horizontal"
              className="rounded-lg border"
              focusable={summaries.length > 0}
            >
              <DataGridRecords
                unwrapped
                aria-label="检索策略汇总"
                records={summaries.map((s, __gridIndex) => {
                  return {
                    id: String(s.strategy),
                    cells: [
                      <DataGridHead scope="row" className="h-auto font-normal">
                        {STRATEGY_NAMES[s.strategy]}
                      </DataGridHead>,
                      <DataGridCell>
                        {s.evaluated}/{queries.length}
                      </DataGridCell>,
                      <DataGridCell>{number(s.recall)}</DataGridCell>,
                      <DataGridCell>{number(s.precision)}</DataGridCell>,
                      <DataGridCell>{number(s.mrr)}</DataGridCell>,
                      <DataGridCell>{number(s.ndcg)}</DataGridCell>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                  };
                })}
                header={
                  <>
                    <DataGridColumns
                      labels={[
                        "策略",
                        <MetricHeading metric="evaluatedQueries">有效 Query</MetricHeading>,
                        <MetricHeading metric="recall">Recall@K</MetricHeading>,
                        <MetricHeading metric="precision">Precision@K</MetricHeading>,
                        <MetricHeading metric="mrr">MRR@K</MetricHeading>,
                        <MetricHeading metric="ndcg">nDCG@K</MetricHeading>,
                      ]}
                    />
                  </>
                }
              />
            </DataGridScrollRegion>
            <p className="text-muted-foreground text-xs">
              未标注文档按 0 计分；没有正例的 Query 不计入均值。标注不完整时指标仅供探索，结果重合不代表相关性。
            </p>
            {changes.map((c) => (
              <p className="text-muted-foreground text-xs" key={c.strategy}>
                {STRATEGY_NAMES[c.strategy]} 相对 BM25 的 nDCG：改善 {c.won} · 持平 {c.tied} · 退步 {c.lost} 条 Query
              </p>
            ))}
            <NativeSelect
              aria-label="当前 Query"
              className={selectClass}
              value={selected?.id ?? ""}
              onChange={(e) => {
                setActiveQuery(e.target.value);
                setActiveDocument("");
              }}
            >
              {queries.map((q) => (
                <NativeSelectOption key={q.id} value={q.id}>
                  {q.id} · {q.text.slice(0, 80)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {selected && (
              <>
                <p className="text-muted-foreground text-xs">
                  当前结果 BM25：k1={selected.result.bm25.k1} · b={selected.result.bm25.b} · 可配置评分
                </p>
                <p className="text-sm break-words">{selected.text}</p>
                {(selected.queryTruncated || selected.result.truncatedDocuments > 0) && (
                  <Alert>
                    <AlertDescription>
                      BM25 使用完整原文；{selected.result.truncatedDocuments} 条语料在向量化时截断
                      {selected.queryTruncated ? "，本条 Dense Query 也已截断" : ""}。两路可见文本范围不同。
                    </AlertDescription>
                  </Alert>
                )}
                <p className="text-muted-foreground text-xs">
                  范围 {selected.result.searched}/{selected.result.documents} 条 · 词项平均长度{" "}
                  {number(selected.result.averageLength, 1)} · 索引{" "}
                  {selected.result.indexCacheHit ? "缓存命中" : "新建"} {number(selected.result.indexMs, 1)} ms · Query
                  编码 {number(selected.inferenceMs, 1)} ms · BM25 {number(selected.result.lexicalMs, 1)} ms · Dense{" "}
                  {number(selected.result.denseMs, 1)} ms · 融合与解释 {number(selected.result.fusionMs, 1)} ms
                  <EmbeddingMetricHelp metric="timings" label="检索阶段耗时" />
                </p>
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">Query 词项与 IDF</summary>
                  {!selected.result.queryTerms.length ? (
                    <p className="mt-2 text-sm">分词后没有可检索词项；BM25 不产生候选。</p>
                  ) : (
                    <DataGridScrollRegion label="Query 词项与 IDF，可横向滚动" axis="horizontal" className="mt-2">
                      <DataGridRecords
                        unwrapped
                        aria-label="Query 词项与 IDF"
                        records={selected.result.queryTerms.map((t, __gridIndex) => {
                          return {
                            id: String(t.term),
                            cells: [
                              <DataGridHead scope="row" className="h-auto font-normal">
                                {t.term}
                              </DataGridHead>,
                              <DataGridCell>
                                {t.documentFrequency}
                                {!t.documentFrequency && " · 未入词表"}
                              </DataGridCell>,
                              <DataGridCell>{number(t.idf)}</DataGridCell>,
                            ],
                            renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                          };
                        })}
                        header={
                          <>
                            <DataGridColumns
                              labels={[
                                "词项",
                                <MetricHeading metric="documentFrequency">文档频率</MetricHeading>,
                                <MetricHeading metric="idf">IDF</MetricHeading>,
                              ]}
                            />
                          </>
                        }
                      />
                    </DataGridScrollRegion>
                  )}
                </details>
                <div className="responsive-cards">
                  {strategies.map((strategy) => (
                    <section
                      key={strategy}
                      className="min-w-0 rounded-xl border p-3"
                      aria-label={`${STRATEGY_NAMES[strategy]} 排名`}
                    >
                      <h3 className="mb-2 text-sm font-medium">
                        <MetricHeading metric={strategy === "hybrid" ? "rrf" : strategy}>
                          {STRATEGY_NAMES[strategy]}
                        </MetricHeading>
                      </h3>
                      <div className="max-h-72 space-y-2 overflow-auto">
                        {rankedHits(selected.result, strategy, report.config.topK).map((hit, index) => (
                          <Button
                            key={hit.id}
                            variant="ghost"
                            size="bare"
                            className="interactive-card block w-full rounded-lg border p-2 text-left"
                            onClick={() => setActiveDocument(hit.id)}
                          >
                            <span className="block text-xs">
                              #{index + 1} · {hit.id} ·{" "}
                              {number(
                                strategy === "bm25"
                                  ? hit.bm25Score
                                  : strategy === "dense"
                                    ? hit.denseScore
                                    : hit.rrfScore,
                              )}
                            </span>
                            <span className="mt-1 line-clamp-2 block text-xs whitespace-normal">{hit.text}</span>
                          </Button>
                        ))}
                        {!rankedHits(selected.result, strategy, report.config.topK).length && (
                          <p className="text-muted-foreground text-xs">无命中</p>
                        )}
                      </div>
                    </section>
                  ))}
                </div>
                <RetrievalDiagnostics
                  key={`diagnostics-${selected.id}`}
                  query={selected}
                  baseline={report.queries.find((q) => q.id === selected.id)!.result}
                  strategies={strategies}
                  topK={report.config.topK}
                  rrfConstant={sets.find((s) => s.id === activeVariant)?.rrfConstant ?? report.config.rrfConstant}
                  documents={report.documents ?? []}
                />
                <RetrievalJudgments
                  key={`judgments-${selected.id}`}
                  query={selected}
                  baseline={report.queries.find((q) => q.id === selected.id)!.result}
                  strategies={strategies}
                  topK={report.config.topK}
                  documents={report.documents ?? []}
                  locked={locked}
                  onJudge={judge}
                />
                {selectedHit && (
                  <section className="bg-card space-y-3 rounded-xl border p-4" aria-label="检索文档解释">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-medium">
                        {selectedHit.id} · 源行 {selectedHit.line} · {selectedHit.documentLength} 词项
                      </h3>
                      {report.collectionId && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onLocate(report.collectionId!, selectedHit.line)}
                        >
                          在向量库定位
                        </Button>
                      )}
                    </div>
                    <pre className="max-h-64 overflow-auto text-sm whitespace-pre-wrap">{selectedHit.text}</pre>
                    {selectedHit.terms.length > 0 && (
                      <DataGridScrollRegion label="命中词评分贡献，可横向滚动" axis="horizontal">
                        <DataGridRecords
                          unwrapped
                          aria-label="命中词评分贡献"
                          records={selectedHit.terms.map((term, __gridIndex) => {
                            return {
                              id: String(term.term),
                              cells: [
                                <DataGridHead scope="row" className="h-auto font-normal">
                                  {term.term}
                                </DataGridHead>,
                                <DataGridCell>{term.frequency}</DataGridCell>,
                                <DataGridCell>{number(term.score)}</DataGridCell>,
                              ],
                              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                            };
                          })}
                          header={
                            <>
                              <DataGridColumns
                                labels={[
                                  "命中词",
                                  <MetricHeading metric="termFrequency">词频</MetricHeading>,
                                  <MetricHeading metric="bm25">BM25 贡献</MetricHeading>,
                                ]}
                              />
                            </>
                          }
                        />
                      </DataGridScrollRegion>
                    )}
                    {selectedHit.explanation != null ? (
                      <details>
                        <summary className="cursor-pointer text-xs">可配置 BM25 评分解释（含词频与长度归一化）</summary>
                        <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">
                          {JSON.stringify(selectedHit.explanation, null, 2)}
                        </pre>
                      </details>
                    ) : (
                      <p className="text-muted-foreground text-xs">未进入 BM25 候选窗口，不提供该路评分解释。</p>
                    )}
                  </section>
                )}
                {strategies.length > 1 && (
                  <p className="text-muted-foreground text-xs">
                    BM25、余弦和 RRF 分数不可直接比较。RRF 使用两路候选排名；缺席某路不贡献该路分数。
                  </p>
                )}
              </>
            )}
          </>
        )}
      </section>
    </WorkbenchSplit>
  );
}
