import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useEffect, useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { encodeEmbeddingBatch } from "@/lib/nlp-embedding-batch";
import { useEmbeddingModels, useEmbeddingOwner } from "@/lib/nlp-embedding-models";
import { useNlpResource } from "@/lib/nlp-resources";
import {
  exportVectorJson,
  exportVectorText,
  type VectorCollection,
  type VectorDataset,
  type VectorSearch,
} from "@/lib/nlp-vector-lab";
import {
  useEmbeddingExperiments,
  updateEmbeddingExperiments,
  runEmbeddingLabTask,
  labTaskProgress,
  setLabTaskDetail,
  useEmbeddingLabTask,
} from "@/lib/nlp-embedding-experiments";
import {
  averageRetrievalMetrics,
  compactHits,
  corpusFingerprint,
  documentKey,
  fingerprintValue,
  parseEvaluationQueries,
  reevaluateRun,
  retrievalMetrics,
  validateJudgments,
  type EvaluatedQuery,
  type EvaluationQuery,
  type EvaluationRun,
} from "@/lib/nlp-retrieval-evaluation";

const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";
const score = (value: number | undefined) => (value == null ? "未评分" : value.toFixed(4));
export function RetrievalEvaluation({
  collections,
  onReplay,
}: {
  collections: VectorCollection[];
  onReplay: (collectionId: string, query: string, line?: number) => void;
}) {
  const journal = useEmbeddingExperiments(),
    task = useEmbeddingLabTask(),
    cache = useEmbeddingModels();
  const owner = useEmbeddingOwner();
  const suite = journal.data.evaluation;
  const [input, setInput] = useState("");
  const [format, setFormat] = useState<"lines" | "jsonl">("lines");
  const selectedIds = suite.collectionIds ?? [];
  const topK = suite.topK ?? "10",
    threshold = suite.threshold ?? "-1",
    allowTruncation = suite.allowTruncation ?? false;
  const setSelectedIds = (update: (ids: string[]) => string[]) =>
    updateEmbeddingExperiments((data) => ({
      ...data,
      evaluation: { ...data.evaluation, collectionIds: update(data.evaluation.collectionIds ?? []) },
    }));
  const setTopK = (value: string) =>
    updateEmbeddingExperiments((data) => ({ ...data, evaluation: { ...data.evaluation, topK: value } }));
  const setThreshold = (value: string) =>
    updateEmbeddingExperiments((data) => ({ ...data, evaluation: { ...data.evaluation, threshold: value } }));
  const setAllowTruncation = (value: boolean) =>
    updateEmbeddingExperiments((data) => ({ ...data, evaluation: { ...data.evaluation, allowTruncation: value } }));
  const [error, setError] = useState("");
  const [datasets, setDatasets] = useState<Record<string, VectorDataset>>({});
  const [activeQuery, setActiveQuery] = useState("");
  const [runIds, setRunIds] = useState<string[] | null>(null);
  const [onlyFailures, setOnlyFailures] = useState(false);
  const [documentFilter, setDocumentFilter] = useState("");
  const [currentQueryFingerprint, setCurrentQueryFingerprint] = useState("");
  const locked = task.running || !!owner || !journal.hydrated;
  const shownRuns = runIds ? suite.runs.filter((run) => runIds.includes(run.id)) : suite.runs.slice(0, 2);
  const filteredQueries = suite.queries.filter(
    (query) =>
      !onlyFailures ||
      shownRuns.some((run) => {
        const metric = run.queries.find((row) => row.id === query.id)?.metrics;
        return metric && metric.recall < 1;
      }),
  );
  const selectedQuery = filteredQueries.find((query) => query.id === activeQuery) ?? filteredQueries[0];
  const reference = datasets[shownRuns[0]?.collectionId] ?? datasets[selectedIds[0]];
  const parsed = useMemo(() => {
    try {
      return { queries: input.trim() ? parseEvaluationQueries(input, format) : [], error: "" };
    } catch (e) {
      return { queries: [], error: String(e).replace(/^Error: /, "") };
    }
  }, [input, format]);
  useEffect(() => {
    let active = true;
    void fingerprintValue(suite.queries).then((value) => {
      if (active) setCurrentQueryFingerprint(value);
    });
    return () => {
      active = false;
    };
  }, [suite.queries]);
  const neededIds = [...new Set([...selectedIds, ...shownRuns.map((run) => run.collectionId)])].sort().join("|");
  useEffect(() => {
    if (!isTauri() || !neededIds) return;
    let active = true;
    void Promise.allSettled(
      neededIds.split("|").map(async (id) => [id, await invoke<VectorDataset>("nlp_vector_read", { id })] as const),
    ).then((values) => {
      if (!active) return;
      setDatasets(Object.fromEntries(values.flatMap((value) => (value.status === "fulfilled" ? [value.value] : []))));
      const failures = values.filter((value) => value.status === "rejected");
      if (failures.length)
        setError(
          `${failures.length} 个评测语料库无法读取，已保留其他可用语料与历史评分。${failures.map((value) => String(value.reason)).join("；")}`,
        );
    });
    return () => {
      active = false;
    };
  }, [neededIds]);
  useNlpResource({
    source: "检索评测集",
    kind: "json",
    filename: "retrieval-queries.jsonl",
    enabled: !!suite.queries.length,
    getText: () =>
      suite.queries.map((q) => JSON.stringify({ id: q.id, query: q.text, relevance: q.relevance })).join("\n"),
  });
  useNlpResource({
    source: "检索评测报告",
    kind: "json",
    filename: "retrieval-evaluation.json",
    enabled: !!shownRuns.length,
    getText: () => JSON.stringify(shownRuns, null, 2),
  });
  function saveQueries() {
    if (!parsed.queries.length) return;
    updateEmbeddingExperiments((data) => ({ ...data, evaluation: { ...data.evaluation, queries: parsed.queries } }));
    setActiveQuery(parsed.queries[0].id);
  }
  function judge(query: EvaluationQuery, id: string, grade: string) {
    updateEmbeddingExperiments((data) => ({
      ...data,
      evaluation: {
        ...data.evaluation,
        queries: data.evaluation.queries.map((row) => {
          if (row.id !== query.id) return row;
          const relevance = { ...row.relevance, ...(grade !== "" ? { [id]: Number(grade) } : {}) };
          if (grade === "") delete relevance[id];
          return { ...row, relevance };
        }),
      },
    }));
  }
  function runEvaluation() {
    const k = Number(topK),
      minimum = Number(threshold);
    if (!selectedIds.length || selectedIds.length > 4 || !suite.queries.length) {
      setError("请选择 1–4 个向量库并保存 Query 评测集。");
      return;
    }
    if (
      !topK.trim() ||
      !Number.isInteger(k) ||
      k < 1 ||
      k > 100 ||
      !threshold.trim() ||
      !Number.isFinite(minimum) ||
      minimum < -1 ||
      minimum > 1
    ) {
      setError("Top-K 为 1–100 的整数，最低余弦分数为 -1 至 1。");
      return;
    }
    setError("");
    const queries = structuredClone(suite.queries),
      name = suite.name.trim(),
      ids = [...selectedIds];
    void runEmbeddingLabTask(async (signal) => {
      const libraries = await Promise.all(ids.map((id) => invoke<VectorDataset>("nlp_vector_read", { id })));
      signal.throwIfAborted();
      const signatures = await Promise.all(libraries.map(corpusFingerprint));
      if (new Set(signatures).size !== 1)
        throw new Error("所选库的文档 ID 或原文不同，不能作为同语料模型对照。请使用同一份语料分别建库。");
      for (const library of libraries) validateJudgments(queries, library);
      const queryFingerprint = await fingerprintValue(queries);
      for (const [modelIndex, library] of libraries.entries()) {
        const start = performance.now(),
          results: EvaluatedQuery[] = [];
        for (const [queryIndex, query] of queries.entries()) {
          signal.throwIfAborted();
          const queryStart = performance.now();
          const encoded = await encodeEmbeddingBatch(
            [{ text: query.text, index: 0 }],
            library.collection.model,
            "query",
            allowTruncation,
            signal,
            (detail) =>
              labTaskProgress(
                `模型 ${modelIndex + 1}/${libraries.length} · Query ${queryIndex + 1}/${queries.length} · ${detail}`,
                modelIndex * queries.length + queryIndex,
                libraries.length * queries.length,
              ),
          );
          signal.throwIfAborted();
          const result = await invoke<VectorSearch>("nlp_vector_search", {
            id: library.collection.id,
            model: library.collection.model,
            revision: encoded.revision,
            fingerprint: (encoded as { fingerprint?: string }).fingerprint,
            vector: encoded.units[0].vector,
            topK: k,
            threshold: minimum,
            label: null,
          });
          signal.throwIfAborted();
          const hits = compactHits(result.hits, library);
          results.push({
            id: query.id,
            text: query.text,
            relevance: { ...query.relevance },
            hits,
            metrics: retrievalMetrics(hits, query.relevance, k),
            relevant: Object.values(query.relevance).filter((grade) => grade > 0).length,
            judgedHits: hits.filter((hit) => Object.hasOwn(query.relevance, hit.id)).length,
            totalMs: performance.now() - queryStart,
            searchMs: result.searchMs,
            truncated: encoded.units[0].tokens > encoded.units[0].usedTokens,
          });
        }
        const result: EvaluationRun = {
          id: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
          suiteName: name,
          corpusFingerprint: signatures[0],
          queryFingerprint,
          collectionId: library.collection.id,
          collectionName: library.collection.name,
          model: library.collection.model,
          modelRevision: library.collection.revision,
          modelFingerprint: (library.collection as { fingerprint?: string }).fingerprint,
          topK: k,
          threshold: minimum,
          allowTruncation,
          metrics: averageRetrievalMetrics(results),
          evaluated: results.filter((query) => query.metrics).length,
          queries: results,
          totalMs: performance.now() - start,
        };
        updateEmbeddingExperiments((data) => ({
          ...data,
          evaluation: { ...data.evaluation, runs: [result, ...data.evaluation.runs].slice(0, 12) },
        }));
      }
      setLabTaskDetail(`评测完成 · ${libraries.length} 个模型库 × ${queries.length} 条 Query`);
    });
  }
  async function rescore() {
    try {
      if (!shownRuns.length) throw new Error("请选择需要重新评分的运行记录。");
      const hash = await fingerprintValue(suite.queries);
      const updated = shownRuns.map((run) => {
        const dataset = datasets[run.collectionId];
        if (!dataset) throw new Error("请等待原向量库读取完成后重新评分。");
        validateJudgments(suite.queries, dataset);
        return {
          ...reevaluateRun(run, suite.queries, hash),
          id: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
          parentRunId: run.id,
        };
      });
      updateEmbeddingExperiments((data) => ({
        ...data,
        evaluation: { ...data.evaluation, runs: [...updated, ...data.evaluation.runs].slice(0, 12) },
      }));
      setRunIds(updated.map((run) => run.id));
    } catch (e) {
      setError(String(e));
    }
  }
  const comparable =
    shownRuns.length < 2 ||
    shownRuns.every(
      (run) =>
        run.corpusFingerprint === shownRuns[0].corpusFingerprint &&
        run.queryFingerprint === shownRuns[0].queryFingerprint &&
        run.topK === shownRuns[0].topK &&
        run.threshold === shownRuns[0].threshold &&
        run.allowTruncation === shownRuns[0].allowTruncation,
    );
  const candidates =
    reference?.rows.filter((row) => {
      if (documentFilter) return `${documentKey(row)} ${row.text}`.toLowerCase().includes(documentFilter.toLowerCase());
      const queryHits = shownRuns.flatMap((run) => run.queries.find((q) => q.id === selectedQuery?.id)?.hits ?? []);
      return (
        queryHits.some((hit) => hit.id === documentKey(row)) ||
        (selectedQuery && Object.hasOwn(selectedQuery.relevance, documentKey(row)))
      );
    }) ?? [];
  return (
    <div className="space-y-5">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <section className="bg-card space-y-3 rounded-xl border p-5">
          <div className="flex items-center gap-2">
            <h2 className="font-medium">Query 评测集</h2>
            <HelpTooltip label="检索评测输入格式">
              纯文本每个非空行是一条 Query；JSONL 需要 query，可选 id 和 relevance。relevance 的键为语料 id 字段， 非
              document_id 分组字段；无自定义 id 时使用 line:源行号。值为 0–3，0 不相关、3 高度相关。
            </HelpTooltip>
          </div>
          <label htmlFor="embedding-evaluation-name" className="block space-y-1 text-xs">
            评测集名称
            <Input
              id="embedding-evaluation-name"
              aria-label="评测集名称"
              disabled={locked}
              value={suite.name}
              onChange={(e) =>
                updateEmbeddingExperiments((data) => ({
                  ...data,
                  evaluation: { ...data.evaluation, name: e.target.value },
                }))
              }
            />
          </label>
          <FileDropzone
            label="导入 Query 文件"
            accept=".txt,.jsonl"
            disabled={locked}
            hint="UTF-8 · 最多 2 MiB / 200 条"
            onFiles={(files) => {
              const file = files[0];
              if (!file) return;
              if (file.size > 2 * 1024 * 1024) {
                setError("文件最多 2 MiB。");
                return;
              }
              void file
                .arrayBuffer()
                .then((buffer) => {
                  setInput(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
                  setFormat(file.name.toLowerCase().endsWith(".jsonl") ? "jsonl" : "lines");
                })
                .catch((e) => setError(String(e)));
            }}
          />
          <NativeSelect
            aria-label="Query 文件格式"
            className={selectClass}
            value={format}
            disabled={locked}
            onChange={(e) => setFormat(e.target.value as "lines" | "jsonl")}
          >
            <NativeSelectOption value="lines">每行一条 Query</NativeSelectOption>
            <NativeSelectOption value="jsonl">JSONL · Query 与相关性标注</NativeSelectOption>
          </NativeSelect>
          <Textarea
            aria-label="批量 Query"
            value={input}
            disabled={locked}
            onChange={(e) => setInput(e.target.value)}
            className="min-h-40 font-mono text-xs"
          />
          {parsed.error && (
            <p role="alert" className="text-destructive text-xs">
              {parsed.error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={locked || !parsed.queries.length} onClick={saveQueries}>
              保存 Query 评测集
            </Button>
            <Button
              variant="outline"
              disabled={!suite.queries.length || locked}
              onClick={() => {
                setFormat("jsonl");
                setInput(
                  suite.queries
                    .map((q) => JSON.stringify({ id: q.id, query: q.text, relevance: q.relevance }))
                    .join("\n"),
                );
              }}
            >
              编辑当前评测集
            </Button>
            <Button
              variant="outline"
              disabled={!suite.queries.length}
              onClick={() =>
                exportVectorText(
                  suite.queries
                    .map((q) => JSON.stringify({ id: q.id, query: q.text, relevance: q.relevance }))
                    .join("\n"),
                  "retrieval-queries.jsonl",
                  "application/x-ndjson;charset=utf-8",
                )
              }
            >
              导出评测集
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            已保存 {suite.queries.length} 条 · 保存新输入将替换当前 Query 与标注，历史运行保留。
          </p>
        </section>
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <h2 className="font-medium">同语料模型对照</h2>
          <div className="max-h-52 space-y-2 overflow-auto">
            {collections.map((collection) => (
              <label key={collection.id} className="flex items-start gap-2 text-sm">
                <Checkbox
                  disabled={locked || !cache.models.some((model) => model.model === collection.model && model.ready)}
                  checked={selectedIds.includes(collection.id)}
                  onCheckedChange={(e) =>
                    setSelectedIds((ids) =>
                      e === true ? [...ids, collection.id].slice(0, 4) : ids.filter((id) => id !== collection.id),
                    )
                  }
                />
                <span>
                  {collection.name}
                  <span className="text-muted-foreground block text-xs">
                    {collection.model} · {collection.count} 条
                  </span>
                </span>
              </label>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            可选 1–4 个库，自动校验语料 id 和原文一致；未提供 id 时按源行配对。评测检索覆盖全库。
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label htmlFor="embedding-evaluation-k" className="space-y-1 text-xs">
              Top-K
              <Input
                id="embedding-evaluation-k"
                aria-label="评测 Top-K"
                value={topK}
                type="number"
                min={1}
                max={100}
                disabled={locked}
                onChange={(e) => setTopK(e.target.value)}
              />
            </label>
            <label htmlFor="embedding-evaluation-threshold" className="space-y-1 text-xs">
              最低余弦分数
              <Input
                id="embedding-evaluation-threshold"
                aria-label="评测最低余弦分数"
                value={threshold}
                type="number"
                min={-1}
                max={1}
                step={0.01}
                disabled={locked}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              disabled={locked}
              checked={allowTruncation}
              onCheckedChange={(e) => setAllowTruncation(e === true)}
            />
            允许 Query 截断并记录
          </label>
          <Button
            disabled={!isTauri() || locked || !selectedIds.length || !suite.queries.length}
            onClick={runEvaluation}
          >
            运行批量检索评测
          </Button>
        </section>
      </div>
      {!!suite.runs.length && (
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">评测运行记录</h2>
            <Button variant="outline" onClick={() => exportVectorJson(shownRuns, "retrieval-evaluation.json")}>
              导出所选报告
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            保留最近 12 次模型运行。无正相关标注的 Query
            不计入均值；未标注文档在指标计算中按未命中相关文档处理，标注不完整时分数仅供当前标注集对照。
          </p>
          <div className="overflow-auto">
            <Table unwrapped className="w-full text-left text-xs">
              <TableHeader>
                <TableRow className="border-b">
                  <TableHead className="p-2">对照</TableHead>
                  <TableHead className="p-2">运行 / 模型库</TableHead>
                  <TableHead className="p-2">已评分</TableHead>
                  <TableHead className="p-2">Recall@K</TableHead>
                  <TableHead className="p-2">MRR@K</TableHead>
                  <TableHead className="p-2">nDCG@K</TableHead>
                  <TableHead className="p-2">总耗时</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suite.runs.map((run) => (
                  <TableRow key={run.id} className="border-b">
                    <TableCell className="p-2">
                      <Checkbox
                        aria-label={`对照 ${run.collectionName} ${run.createdAt}`}
                        checked={shownRuns.some((r) => r.id === run.id)}
                        onCheckedChange={(e) =>
                          setRunIds(
                            e === true
                              ? [...shownRuns.map((r) => r.id), run.id].slice(-4)
                              : shownRuns.filter((r) => r.id !== run.id).map((r) => r.id),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell className="p-2">
                      {run.collectionName}
                      <span className="text-muted-foreground block">
                        {new Date(run.createdAt).toLocaleString()} · K={run.topK}
                      </span>
                    </TableCell>
                    <TableCell className="p-2">
                      {run.evaluated}/{run.queries.length}
                    </TableCell>
                    <TableCell className="p-2 font-mono">{score(run.metrics?.recall)}</TableCell>
                    <TableCell className="p-2 font-mono">{score(run.metrics?.mrr)}</TableCell>
                    <TableCell className="p-2 font-mono">{score(run.metrics?.ndcg)}</TableCell>
                    <TableCell className="p-2">{(run.totalMs / 1000).toFixed(2)} s</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {!comparable && (
            <Alert>
              <AlertDescription>所选运行的语料、Query 标注或检索参数不同，不能直接比较指标差异。</AlertDescription>
            </Alert>
          )}
          {shownRuns.some((run) => run.queryFingerprint !== currentQueryFingerprint) && (
            <Alert>
              <AlertDescription>
                Query 或标注已变化，表格仍是历史评分。只修改标注时可用已有命中重新评分；修改 Query 后需重新检索。
              </AlertDescription>
            </Alert>
          )}
          <Button
            variant="outline"
            disabled={locked}
            onClick={() => {
              void rescore();
            }}
          >
            按当前标注重新评分
          </Button>
        </section>
      )}
      {!!suite.queries.length && (
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-medium">Query 与相关性标注</h2>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={onlyFailures} onCheckedChange={(e) => setOnlyFailures(e === true)} />
              仅显示漏检 Query
            </label>
          </div>
          <NativeSelect
            aria-label="评测 Query"
            className={selectClass}
            value={selectedQuery?.id ?? ""}
            onChange={(e) => setActiveQuery(e.target.value)}
          >
            {filteredQueries.map((query) => (
              <NativeSelectOption key={query.id} value={query.id}>
                {query.id} · {query.text.slice(0, 100)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {selectedQuery && <p className="text-sm whitespace-pre-wrap">{selectedQuery.text}</p>}
          {selectedQuery && shownRuns.length > 0 && (
            <div className="overflow-auto">
              <Table unwrapped className="w-full text-left text-xs">
                <TableHeader>
                  <TableRow>
                    <TableHead className="p-2">模型库</TableHead>
                    <TableHead className="p-2">Recall@K</TableHead>
                    <TableHead className="p-2">MRR@K</TableHead>
                    <TableHead className="p-2">nDCG@K</TableHead>
                    <TableHead className="p-2">相对首列命中变化</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownRuns.map((run) => {
                    const result = run.queries.find((query) => query.id === selectedQuery.id);
                    const base = shownRuns[0].queries.find((query) => query.id === selectedQuery.id)?.hits ?? [];
                    const added = result?.hits.filter((hit) => !base.some((other) => other.id === hit.id)).length ?? 0;
                    const removed = base.filter((hit) => !result?.hits.some((other) => other.id === hit.id)).length;
                    return (
                      <TableRow key={run.id} className="border-t">
                        <TableCell className="p-2">
                          {run.collectionName}
                          {result?.truncated && " · Query 已截断"}
                        </TableCell>
                        <TableCell className="p-2">{score(result?.metrics?.recall)}</TableCell>
                        <TableCell className="p-2">{score(result?.metrics?.mrr)}</TableCell>
                        <TableCell className="p-2">{score(result?.metrics?.ndcg)}</TableCell>
                        <TableCell className="p-2">
                          {comparable ? `新增 ${added} · 减少 ${removed}` : "条件不同"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <Input
            aria-label="查找待标注文档"
            placeholder="按文档 ID 或原文查找，可标注未召回的相关文档"
            value={documentFilter}
            onChange={(e) => setDocumentFilter(e.target.value)}
          />
          {!reference && (
            <p className="text-muted-foreground text-xs">
              先选择向量库，即可查找全文并标注；运行后默认展示命中与已有标注的并集。
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            0 不相关 · 1 部分相关 · 2 相关 · 3 高度相关。当前匹配 {candidates.length} 条，展示前 100 条。
          </p>
          <div className="max-h-[640px] space-y-2 overflow-auto">
            {selectedQuery &&
              candidates.slice(0, 100).map((row) => {
                const id = documentKey(row);
                return (
                  <article key={id} className="space-y-2 rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs">
                        {id} · 源行 {row.line}
                      </span>
                      <NativeSelect
                        aria-label={`相关性 ${id}`}
                        className="bg-background h-8 rounded-md border px-2 text-xs"
                        disabled={locked}
                        value={Object.hasOwn(selectedQuery.relevance, id) ? selectedQuery.relevance[id] : ""}
                        onChange={(e) => judge(selectedQuery, id, e.target.value)}
                      >
                        <NativeSelectOption value="">未标注</NativeSelectOption>
                        {[0, 1, 2, 3].map((grade) => (
                          <NativeSelectOption key={grade} value={grade}>
                            {grade}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </div>
                    <p className="text-sm break-words whitespace-pre-wrap">{row.text}</p>
                    <div className="flex flex-wrap gap-3">
                      {shownRuns.map((run) => {
                        const query = run.queries.find((q) => q.id === selectedQuery.id),
                          hit = query?.hits.find((h) => h.id === id);
                        return (
                          <Button
                            key={run.id}
                            size="sm"
                            variant="outline"
                            onClick={() => onReplay(run.collectionId, query?.text ?? selectedQuery.text, hit?.line)}
                          >
                            {run.collectionName} · {hit ? `#${hit.rank} · ${hit.score.toFixed(4)}` : "未召回"}
                          </Button>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
          </div>
        </section>
      )}
    </div>
  );
}
