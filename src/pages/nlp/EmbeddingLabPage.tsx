import { Progress } from "@/components/ui/progress";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { invokeCommand as invoke } from "@/lib/command-error";
import { readVectorPages } from "@/lib/vector-pages";
import { Database, Download, RefreshCw, Search, Trash2 } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { LabModeTabs } from "@/components/layout/LabModeTabs";
import { StaggerList } from "@/components/layout/motion";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import {
  Metric,
  RetrievalScoreChart,
  VectorAnalysisCharts,
  VectorNeighborhoodTable,
  VectorProjection,
} from "@/components/nlp/VectorCharts";
import { Button } from "@/components/ui/button";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogBody,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { type EmbeddingConfig } from "@/lib/nlp-embedding";
import {
  downloadEmbeddingModel,
  refreshEmbeddingCache,
  removeEmbeddingModel,
  useEmbeddingModels,
  useEmbeddingOwner,
  type EmbeddingCache,
  getEmbeddingModelOptions,
  importEmbeddingModel,
  useEmbeddingSession,
  unloadEmbeddingSession,
} from "@/lib/nlp-embedding-models";
import { encodeEmbeddingBatch } from "@/lib/nlp-embedding-batch";
import {
  exportVectorJson,
  parseVectorCorpus,
  projectQuery,
  vectorRows,
  vectorMetadataFields,
  VECTOR_TEXT_LIMIT,
  type CorpusLine,
  type VectorCollection,
  type VectorDataset,
  type VectorSearch,
} from "@/lib/nlp-vector-lab";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { useNlpResource } from "@/lib/nlp-resources";
import { RetrievalEvaluation } from "@/components/nlp/RetrievalEvaluation";
import { EmbeddingDatasetInput } from "@/components/nlp/EmbeddingDatasetInput";
import {
  useEmbeddingExperiments,
  setLabDraft,
  updateEmbeddingExperiments,
  saveSearchSnapshot,
  runEmbeddingLabTask,
  useEmbeddingLabTask,
  cancelEmbeddingLabTask,
  labTaskProgress,
  setLabTaskDetail,
  setLabTaskCommitting,
  type SearchSnapshot,
  type LabDraft,
  flushEmbeddingExperiments,
  loadEmbeddingExperiments,
} from "@/lib/nlp-embedding-experiments";
import {
  analysisKey,
  requestVectorAnalysis,
  useVectorAnalysisStatus,
  type AnalysisSettings,
  invalidateVectorAnalysis,
} from "@/lib/nlp-embedding-analysis";
import { useDesktopTask } from "@/hooks/useDesktopTask";

type Tab = LabDraft["tab"];
const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";
function fieldValue(row: CorpusLine, field: string): string | number | boolean | null {
  if (field === "label") return row.label;
  if (field === "documentId") return row.documentId ?? null;
  if (field === "id") return row.id ?? null;
  return row.metadata?.[field.replace(/^metadata\./u, "")] ?? null;
}
function decodeFilterValue(value: string): string | number | boolean | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null || typeof parsed === "string" || typeof parsed === "boolean" || typeof parsed === "number")
      return parsed;
  } catch {
    /* Historical snapshots stored the label without JSON encoding. */
  }
  return value;
}
const tabs: { value: Tab; label: string }[] = [
  { value: "models", label: "模型管理" },
  { value: "build", label: "语料建库" },
  { value: "analysis", label: "向量库分析" },
  { value: "search", label: "模拟检索" },
  { value: "evaluation", label: "批量评测与对比" },
];

export default function EmbeddingLabPage() {
  const desktop = isTauri();
  const { text, setText, secondaryText: query, setSecondaryText: setQuery } = useNlpWorkspace("/nlp/embedding");
  const cache = useEmbeddingModels();
  const owner = useEmbeddingOwner();
  const session = useEmbeddingSession();
  const journal = useEmbeddingExperiments();
  const task = useEmbeddingLabTask();
  const {
    tab,
    source,
    model,
    format,
    name,
    filename,
    truncation,
    queryTruncation,
    collectionId,
    topK,
    threshold,
    label,
    groupField,
  } = journal.data.draft;
  const setTab = (value: Tab) => setLabDraft("tab", value);
  const setSource = (value: EmbeddingConfig["source"]) => setLabDraft("source", value);
  const setModel = (value: string) => setLabDraft("model", value);
  const setFormat = (value: "lines" | "jsonl") => setLabDraft("format", value);
  const setName = (value: string) => setLabDraft("name", value);
  const setFilename = (value: string) => setLabDraft("filename", value);
  const setTruncation = (value: boolean) => setLabDraft("truncation", value);
  const setQueryTruncation = (value: boolean) => setLabDraft("queryTruncation", value);
  const setCollectionId = (value: string | ((current: string) => string)) => setLabDraft("collectionId", value);
  const setTopK = (value: string) => setLabDraft("topK", value);
  const setThreshold = (value: string) => setLabDraft("threshold", value);
  const setLabel = (value: string) => setLabDraft("label", value);
  const [collections, setCollections] = useState<VectorCollection[]>([]);
  const [dataset, setDataset] = useState<VectorDataset | null>(null);
  const [historyId, setHistoryId] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const { detail, progress, running: busy, committing } = task;
  const setDetail = setLabTaskDetail,
    setCommitting = setLabTaskCommitting;
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [error, setError] = useState("");
  const [deletePlan, setDeletePlan] = useState<{ model: EmbeddingCache } | { collection: VectorCollection } | null>(
    null,
  );
  const mounted = useRef(true);
  const draftRestored = useRef(false);
  const [selectionLines, setSelectionLines] = useState<number[]>([]);
  const analysisSettings: AnalysisSettings = {
    sampleSize: Number(journal.data.draft.analysisSampleSize),
    seed: Number(journal.data.draft.analysisSeed),
    groupField,
    stratified: journal.data.draft.analysisStratified,
    neighborScope: journal.data.draft.analysisNeighborScope,
  };
  const reportKey = analysisKey(collectionId, analysisSettings);
  const analysisStatus = useVectorAnalysisStatus(reportKey);
  const selectedCollection = collections.find((c) => c.id === collectionId) ?? null;
  const report = journal.data.reports[reportKey] ?? null;
  const currentDataset = dataset?.collection.id === collectionId ? dataset : null;
  const locked = busy || !!owner || !journal.hydrated;
  const models = getEmbeddingModelOptions(cache.models);
  const cachedModels = models.filter((m) => cache.models.some((c) => c.model === m.id && c.ready));
  const effectiveModel = cachedModels.some((m) => m.id === model) ? model : (cachedModels[0]?.id ?? "");
  const parsed = useMemo(() => {
    if (!text.trim()) return { result: null, error: "" };
    try {
      return { result: parseVectorCorpus(text, format), error: "" };
    } catch (e) {
      return { result: null, error: String(e).replace(/^Error: /, "") };
    }
  }, [text, format]);
  const refreshCollections = useCallback(async () => {
    if (!desktop) return;
    const values = await invoke<VectorCollection[]>("nlp_vector_list");
    if (!mounted.current) return;
    setCollections(values);
    setLabDraft("collectionId", (id) => (values.some((c) => c.id === id) ? id : (values[0]?.id ?? "")));
  }, [desktop]);
  useEffect(() => {
    mounted.current = true;
    if (!journal.hydrated) return;
    void refreshCollections().catch((e) => {
      if (mounted.current) setError(String(e));
    });
    return () => {
      mounted.current = false;
    };
  }, [refreshCollections, journal.hydrated, task.revision]);
  useDesktopTask(busy, progress === undefined ? undefined : progress * 100, !!task.error);
  useEffect(() => {
    if (!journal.hydrated || draftRestored.current) return;
    draftRestored.current = true;
    if (!text && journal.data.draft.corpusText) setText(journal.data.draft.corpusText);
    if (!query && journal.data.draft.queryText) setQuery(journal.data.draft.queryText);
  }, [journal.hydrated, journal.data.draft.corpusText, journal.data.draft.queryText, text, query, setText, setQuery]);
  useEffect(() => {
    if (!draftRestored.current) return;
    updateEmbeddingExperiments((data) => ({ ...data, draft: { ...data.draft, corpusText: text, queryText: query } }));
  }, [text, query]);
  useEffect(
    () => () => {
      void flushEmbeddingExperiments();
    },
    [],
  );
  useEffect(() => {
    let active = true;
    setSelected(null);
    setSelectionLines([]);
    setDataset(null);
    if (!collectionId || !desktop) {
      setLoadingLibrary(false);
      return;
    }
    setLoadingLibrary(true);
    const controller = new AbortController();
    void readVectorPages(collectionId, controller.signal)
      .then((value) => {
        if (active) setDataset(value);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoadingLibrary(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [collectionId, desktop]);
  const searchHistory = journal.data.searches.filter((entry) => entry.collection.id === collectionId);
  const storedSearch = searchHistory.find((entry) => entry.id === historyId) ?? searchHistory[0] ?? null;
  const visibleSearch = storedSearch?.textByReference
    ? {
        ...storedSearch,
        result: {
          ...storedSearch.result,
          hits: storedSearch.result.hits.map((hit) => ({
            ...hit,
            text: currentDataset?.rows.find((row) => row.line === hit.line)?.text ?? "正在读取原文…",
          })),
        },
      }
    : storedSearch;
  const staleSearch =
    visibleSearch &&
    (visibleSearch.query !== query ||
      visibleSearch.topK !== Number(topK) ||
      visibleSearch.threshold !== Number(threshold) ||
      visibleSearch.label !== label ||
      (visibleSearch.groupField ?? "label") !== groupField ||
      (visibleSearch.tokens > visibleSearch.usedTokens && !queryTruncation));
  const queryPoint = report && visibleSearch ? projectQuery(visibleSearch.vector, report.projection) : undefined;
  const selectedRow = currentDataset?.rows.find((r) => r.line === selected);
  useNlpResource({
    source: "Embedding 向量库分析报告",
    kind: "json",
    filename: "vector-analysis.json",
    enabled: !!report,
    getText: () => (report ? JSON.stringify(report, null, 2) : ""),
  });
  useNlpResource({
    source: "模拟检索结果",
    kind: "json",
    filename: "vector-search.json",
    enabled: !!visibleSearch,
    getText: () => (visibleSearch ? JSON.stringify(visibleSearch, null, 2) : ""),
  });
  useNlpResource({ source: "选中的向量语料", enabled: !!selectedRow, getText: () => selectedRow?.text ?? "" });
  useNlpResource({ source: "Query 输入", enabled: !!query, getText: () => query });

  const run = runEmbeddingLabTask;
  const onProgress = labTaskProgress;
  function build() {
    const input = parsed.result;
    if (!input || !effectiveModel) return;
    const buildName = name.trim();
    const buildSource = filename || "粘贴语料";
    if (new TextEncoder().encode(buildName).length > 240 || new TextEncoder().encode(buildSource).length > 512) {
      setError("向量库名称最多 240 字节，来源文件名最多 512 字节；请缩短后再向量化。");
      return;
    }
    void run(async (signal) => {
      const encoded = await encodeEmbeddingBatch(
        input.rows.map((r) => ({ text: r.text, index: r.line - 1 })),
        effectiveModel,
        "passage",
        truncation,
        signal,
        onProgress,
      );
      signal.throwIfAborted();
      setCommitting(true);
      onProgress("写入本地向量库…");
      const saved = await invoke<VectorCollection>("nlp_vector_create", {
        input: {
          name: buildName,
          model: effectiveModel,
          revision: encoded.revision,
          fingerprint: encoded.fingerprint,
          embeddingConfig: encoded.modelSpec,
          source: buildSource,
          rows: vectorRows(input.rows, encoded.units),
        },
      });
      setCollectionId(saved.id);
      setTab("analysis");
      if (mounted.current) await refreshCollections();
      setDetail(`已保存「${saved.name}」· ${saved.count} 条${saved.truncated ? ` · ${saved.truncated} 条已截断` : ""}`);
    });
  }
  function search() {
    if (!selectedCollection) return;
    const k = Number(topK),
      minimum = Number(threshold);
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
      setError("Top-K 必须是 1–100 的整数，余弦阈值必须在 -1 至 1 之间。");
      return;
    }
    const capturedQuery = query,
      capturedLabel = label,
      collection = selectedCollection;
    void run(async (signal) => {
      const started = performance.now();
      const encoded = await encodeEmbeddingBatch(
        [{ text: capturedQuery, index: 0 }],
        collection.model,
        "query",
        queryTruncation,
        signal,
        onProgress,
      );
      signal.throwIfAborted();
      onProgress("检索本地向量库…");
      const result = await invoke<VectorSearch>("nlp_vector_search", {
        id: collection.id,
        model: collection.model,
        revision: encoded.revision,
        fingerprint: encoded.fingerprint,
        vector: encoded.units[0].vector,
        topK: k,
        threshold: minimum,
        label: null,
        filter: capturedLabel
          ? {
              field: groupField,
              value: decodeFilterValue(capturedLabel),
            }
          : null,
      });
      signal.throwIfAborted();
      const snapshot: SearchSnapshot = {
        collection,
        query: capturedQuery,
        topK: k,
        threshold: minimum,
        label: capturedLabel,
        groupField,
        filterValue: capturedLabel ? decodeFilterValue(capturedLabel) : undefined,
        vector: encoded.units[0].vector,
        inferenceMs: encoded.inferenceMs,
        timings: encoded.timings ? { ...encoded.timings } : undefined,
        totalMs: performance.now() - started,
        tokens: encoded.units[0].tokens,
        usedTokens: encoded.units[0].usedTokens,
        result,
      };
      const saved = saveSearchSnapshot(snapshot);
      if (mounted.current) setHistoryId(saved.id ?? "");
      void requestVectorAnalysis(collection.id, analysisSettings).catch(() => {});
      setDetail(`检索完成 · 命中 ${result.hits.length} 条`);
    });
  }
  async function importFile(file: File) {
    if (locked) return;
    if (file.size > VECTOR_TEXT_LIMIT) {
      setError("文件最多 8 MiB。");
      return;
    }
    await run(async (signal) => {
      const input = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      signal.throwIfAborted();
      const nextFormat = file.name.toLowerCase().endsWith(".jsonl") ? "jsonl" : "lines";
      parseVectorCorpus(input, nextFormat);
      setText(input);
      setFormat(nextFormat);
      setFilename(file.name);
      if (!name) setName(file.name.replace(/\.[^.]+$/, ""));
      setError("");
      setDetail(`已导入 ${file.name}`);
    });
  }
  function confirmDelete() {
    const plan = deletePlan;
    if (!plan) return;
    setDeletePlan(null);
    void run(async () => {
      setCommitting(true);
      if ("model" in plan) {
        await removeEmbeddingModel(plan.model);
        setDetail("模型缓存已删除");
      } else {
        await invoke("nlp_vector_remove", { id: plan.collection.id, expectedCount: plan.collection.count });
        invalidateVectorAnalysis(plan.collection.id);
        updateEmbeddingExperiments((data) => ({
          ...data,
          reports: Object.fromEntries(
            Object.entries(data.reports).filter(([, value]) => value.collection.id !== plan.collection.id),
          ),
          searches: data.searches.filter((value) => value.collection.id !== plan.collection.id),
        }));
        await refreshCollections();
        setDetail("向量库已删除");
      }
    });
  }
  return (
    <PageShell wide>
      <ToolPageHead
        title="Embedding 实验室"
        help="语料和 Query 在本机执行推理。向量库保存文本、源行、分组和模型版本；支持余弦精确检索。"
        actions={<NlpShareButton />}
      />
      <div className="mb-5">
        <LabModeTabs label="Embedding 实验模式" value={tab} options={tabs} onChange={setTab} />
      </div>
      {!desktop && (
        <Alert className="mb-4">
          <AlertDescription>
            请在 Windows 桌面应用中管理模型、保存向量库和运行实验。当前浏览器页面可编辑和检查语料格式。
          </AlertDescription>
        </Alert>
      )}
      {(error || cache.error || task.error || journal.error) && (
        <Alert className="mb-4" variant="destructive">
          <AlertDescription>{error || cache.error || task.error || journal.error}</AlertDescription>
        </Alert>
      )}
      {journal.error && (
        <Button
          className="mb-4"
          variant="outline"
          onClick={() => {
            void loadEmbeddingExperiments(true).then(() => flushEmbeddingExperiments());
          }}
        >
          重试读取与保存实验记录
        </Button>
      )}
      {(detail || owner) && (
        <div className="bg-muted/30 mb-4 space-y-2 rounded-lg border px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <p role="status" className="text-sm">
              {detail || `当前任务：${owner}`}
            </p>
            {busy && !committing && (
              <Button variant="outline" size="sm" onClick={cancelEmbeddingLabTask}>
                取消任务
              </Button>
            )}
          </div>
          {progress !== undefined && (
            <Progress className="h-2 w-full" value={progress} max={1} aria-label="实验任务进度" />
          )}
          {busy && (
            <p className="text-muted-foreground text-xs">切换页面后任务继续运行；关闭应用会中断未完成的计算。</p>
          )}
        </div>
      )}
      {tab === "models" && (
        <section className="space-y-4" aria-label="Embedding 模型管理">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="min-w-56 space-y-1 text-xs">
              模型下载源
              <NativeSelect
                className={selectClass}
                aria-label="模型下载源"
                value={source}
                disabled={locked}
                onChange={(e) => setSource(e.target.value as EmbeddingConfig["source"])}
              >
                <NativeSelectOption value="hf-mirror">hf-mirror.com</NativeSelectOption>
                <NativeSelectOption value="huggingface">huggingface.co</NativeSelectOption>
              </NativeSelect>
            </label>
            <Button
              variant="outline"
              disabled={!desktop || locked || cache.loading}
              onClick={() => {
                void refreshEmbeddingCache(true).catch((e) => setError(String(e)));
              }}
            >
              <RefreshCw className="size-4" />
              校验并刷新缓存
            </Button>
          </div>
          <div className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
            <p className="text-sm">
              内存模型：{session.model ?? "未加载"}
              {session.busy ? " · 推理中" : session.model ? " · 空闲 5 分钟后释放" : ""}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={!session.model || session.busy}
                onClick={() => {
                  try {
                    unloadEmbeddingSession();
                  } catch (e) {
                    setError(String(e));
                  }
                }}
              >
                释放内存模型
              </Button>
              <Button
                disabled={!desktop || locked}
                onClick={() => {
                  void run(async (signal) => {
                    const imported = await importEmbeddingModel(signal, setDetail);
                    if (imported) setDetail(`已导入本地模型：${imported.descriptor?.label ?? imported.model}`);
                  });
                }}
              >
                导入本地模型包
              </Button>
            </div>
          </div>
          <details className="rounded-xl border p-4 text-xs">
            <summary className="cursor-pointer font-medium">本地模型包格式与适用条件</summary>
            <p className="mt-3">
              选择本地目录，应用复制已验证文件到共享缓存。支持自含的 BERT / XLM-R ONNX q8
              模型；外部权重和自定义代码不适用。
            </p>
            <p className="mt-2 font-mono">
              embedding-model.json、config.json、tokenizer.json、tokenizer_config.json、onnx/model_quantized.onnx
            </p>
            <p className="mt-2">
              embedding-model.json 需要 schemaVersion=1、label、dimensions、maxTokens、pooling（mean /
              cls）、queryPrefix 和 passagePrefix。维度为 2–4096，前缀必须符合模型训练约定。
            </p>
          </details>
          <StaggerList className="grid gap-4 lg:grid-cols-2">
            {models.map((m) => {
              const entry = cache.models.find((c) => c.model === m.id);
              return (
                <article key={m.id} className="bg-card h-full space-y-4 rounded-xl border p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-medium">{m.label}</h2>
                      <p className="text-muted-foreground mt-1 font-mono text-xs break-all">{m.id}</p>
                    </div>
                    <span className="bg-muted shrink-0 rounded-md px-2 py-1 text-xs">
                      {entry?.ready ? "已缓存 · 可离线" : entry?.bytes ? "缓存不完整" : "未下载"}
                    </span>
                  </div>
                  {entry?.error && (
                    <p role="alert" className="text-destructive text-xs">
                      {entry.error}
                    </p>
                  )}
                  <dl className="grid grid-cols-3 gap-3 text-xs">
                    <div>
                      <dt className="text-muted-foreground">向量维度</dt>
                      <dd className="mt-1 font-mono">{m.dimensions}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">单条 Token 上限</dt>
                      <dd className="mt-1 font-mono">{m.maxTokens}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">磁盘占用</dt>
                      <dd className="mt-1 font-mono">{((entry?.bytes ?? 0) / 1048576).toFixed(1)} MiB</dd>
                    </div>
                  </dl>
                  <p className="text-muted-foreground text-xs">
                    {m.local
                      ? `本地模型 · ${m.pooling} Pooling · Query 前缀 ${m.queryPrefix || "无"} · 语料前缀 ${m.passagePrefix || "无"}`
                      : m.prefix
                        ? "中英文检索；Query 自动添加 query:，语料添加 passage:。"
                        : "适用于英语语料，不添加任务前缀。"}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      disabled={!desktop || locked || cache.loading}
                      onClick={() => {
                        void run(async (signal) => {
                          if (m.local) await refreshEmbeddingCache(true);
                          else await downloadEmbeddingModel(m.id, source, signal, onProgress);
                          signal.throwIfAborted();
                          setDetail(`${m.label} 缓存已就绪`);
                        });
                      }}
                    >
                      <Download className="size-4" />
                      {m.local || entry?.ready ? "校验模型" : entry?.bytes ? "补全模型缓存" : "下载到本地"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={locked || !entry?.bytes}
                      aria-label={`删除 ${m.id} 缓存`}
                      onClick={() => {
                        void run(async (signal) => {
                          const entries = await refreshEmbeddingCache(true);
                          signal.throwIfAborted();
                          const plan = entries.find((c) => c.model === m.id);
                          if (plan?.bytes) setDeletePlan({ model: plan });
                          setDetail("");
                        });
                      }}
                    >
                      <Trash2 className="size-4" />
                      删除缓存
                    </Button>
                  </div>
                  <details className="text-muted-foreground text-xs">
                    <summary className="cursor-pointer">版本与缓存文件</summary>
                    <p className="mt-2 break-all">固定版本：{m.revision}</p>
                    <p className="mt-2 break-all">{entry?.directory ?? "等待桌面缓存信息"}</p>
                    <ul className="mt-2 space-y-1">
                      {entry?.files.map((f) => (
                        <li key={f} className="break-all">
                          {f}
                        </li>
                      ))}
                    </ul>
                  </details>
                </article>
              );
            })}
          </StaggerList>
          {cache.models
            .filter((entry) => !entry.descriptor && entry.error && !models.some((model) => model.id === entry.model))
            .map((entry) => (
              <Alert key={entry.model} variant="destructive">
                <AlertDescription>
                  {entry.model} · {entry.error}。请重新导入原模型包修复登记。
                </AlertDescription>
              </Alert>
            ))}
          <p className="text-muted-foreground text-xs">
            首次下载权重：E5 约 118 MB，MiniLM 约 23 MB。文本对比和此实验室共用设置中的 NLP
            缓存目录。模型下载使用应用网络代理。
          </p>
        </section>
      )}
      {tab === "build" && (
        <WorkbenchSplit
          storageKey="embedding-corpus"
          label="调整语料与建库参数宽度"
          defaultRatio={57}
          minFirst={320}
          minSecond={300}
          className="items-start"
        >
          <section className="bg-card space-y-4 rounded-xl border p-5" aria-label="逐行语料输入">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-medium">语料</h2>
              <HelpTooltip label="逐行语料格式">
                每个非空行生成一个向量，保留原始行号，空行忽略、重复文本保留。JSONL 每行需要字符串 text，可选字符串
                label 作为主题标签、document_id 作为来源文档，两者独立保存；其他标量字段保留为元数据。
              </HelpTooltip>
            </div>
            <EmbeddingDatasetInput
              disabled={locked}
              onApply={(value, sourceName) => {
                setText(value);
                setFormat("jsonl");
                setFilename(sourceName);
              }}
            />
            <FileDropzone
              label="导入语料文件"
              accept=".txt,.jsonl"
              disabled={locked}
              hint="UTF-8 · 单文件 · 最多 8 MiB / 5000 条；纯文本或 JSONL"
              onFiles={(files) => {
                if (files[0]) void importFile(files[0]);
              }}
            />
            <label className="block space-y-1 text-xs">
              语料格式
              <NativeSelect
                aria-label="语料格式"
                className={selectClass}
                value={format}
                disabled={locked}
                onChange={(e) => setFormat(e.target.value as "lines" | "jsonl")}
              >
                <NativeSelectOption value="lines">纯文本 · 每行一条</NativeSelectOption>
                <NativeSelectOption value="jsonl">JSONL · text + 可选分组</NativeSelectOption>
              </NativeSelect>
            </label>
            <Textarea
              aria-label="逐行语料"
              value={text}
              disabled={locked}
              onChange={(e) => {
                setText(e.target.value);
                setFilename("");
              }}
              placeholder="输入语料，每个非空行作为一条；最多 5000 条。"
              className="min-h-80 resize-y font-mono text-sm"
            />
            {parsed.error && (
              <p role="alert" className="text-destructive text-sm">
                {parsed.error}
              </p>
            )}
            {parsed.result && (
              <p className="text-muted-foreground text-xs">
                {parsed.result.rows.length} 条有效语料 · 忽略 {parsed.result.blank} 个空行 · 保留{" "}
                {parsed.result.duplicates} 条重复文本 · {parsed.result.rows.filter((r) => r.label).length} 条有分组
              </p>
            )}
          </section>
          <section className="bg-card space-y-5 rounded-xl border p-5" aria-label="向量化设置">
            <h2 className="font-medium">建立向量库</h2>
            <label htmlFor="vector-collection-name" className="block space-y-1 text-xs">
              向量库名称
              <Input
                id="vector-collection-name"
                aria-label="向量库名称"
                value={name}
                disabled={locked}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
              />
            </label>
            <label className="block space-y-1 text-xs">
              已缓存的 Embedding 模型
              <NativeSelect
                aria-label="建库模型"
                className={selectClass}
                value={effectiveModel}
                disabled={locked}
                onChange={(e) => setModel(e.target.value)}
              >
                {!cachedModels.length && <NativeSelectOption value="">暂无完整缓存</NativeSelectOption>}
                {cachedModels.map((m) => (
                  <NativeSelectOption key={m.id} value={m.id}>
                    {m.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            {!cachedModels.length && <p className="text-muted-foreground text-xs">请先在模型管理中下载模型。</p>}
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                className="mt-1"
                checked={truncation}
                disabled={locked}
                onCheckedChange={(e) => setTruncation(e === true)}
              />
              允许超长语料截断并记录
            </label>
            <p className="text-muted-foreground text-xs">
              每条最多 {models.find((m) => m.id === effectiveModel)?.maxTokens ?? "模型限定"} Tokens（包含任务前缀与特殊
              Token）。
              {truncation ? "超出部分不参与向量计算，原文保留。" : "超过上限时停止建库，并报告源行位置。"}
            </p>
            <Button
              className="w-full"
              disabled={!desktop || locked || !effectiveModel || !name.trim() || !parsed.result}
              onClick={build}
            >
              <Database className="size-4" />
              向量化并保存
            </Button>
            <p className="text-muted-foreground text-xs">
              保存为新的本地向量库。切换页面后继续计算；取消或推理失败时不保存部分结果。
            </p>
          </section>
        </WorkbenchSplit>
      )}
      {tab === "evaluation" && (
        <RetrievalEvaluation
          collections={collections}
          onReplay={(id, value, line) => {
            setCollectionId(id);
            setQuery(value);
            setSelected(line ?? null);
            setTab("search");
          }}
        />
      )}
      {(tab === "analysis" || tab === "search") && (
        <div className="space-y-5">
          <section className="bg-card space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-60 flex-1 space-y-1 text-xs">
                本地向量库
                <NativeSelect
                  aria-label="本地向量库"
                  className={selectClass}
                  value={collectionId}
                  disabled={busy}
                  onChange={(e) => setCollectionId(e.target.value)}
                >
                  {!collections.length && <NativeSelectOption value="">暂无向量库</NativeSelectOption>}
                  {collections.map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {c.name} · {c.count} 条 · {new Date(c.createdAt).toLocaleString()}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
              <Button
                variant="outline"
                disabled={!desktop || busy}
                onClick={() => {
                  void refreshCollections().catch((e) => setError(String(e)));
                }}
                aria-label="刷新向量库"
              >
                <RefreshCw className="size-4" />
              </Button>
              <Button
                variant="outline"
                disabled={busy || !currentDataset}
                onClick={() =>
                  currentDataset &&
                  exportVectorJson(
                    {
                      schema: "lml-vector-dataset",
                      version: 2,
                      normalized: true,
                      dtype: "q8",
                      role: "passage",
                      ...currentDataset,
                    },
                    "vector-dataset.json",
                  )
                }
              >
                <Download className="size-4" />
                导出向量库
              </Button>
              <Button
                variant="outline"
                disabled={busy || !selectedCollection}
                onClick={() => selectedCollection && setDeletePlan({ collection: selectedCollection })}
              >
                <Trash2 className="size-4" />
                删除向量库
              </Button>
            </div>
            {selectedCollection ? (
              <p className="text-muted-foreground text-xs">
                {selectedCollection.model} · {selectedCollection.dimensions} 维 · {selectedCollection.count} 条 · 创建于{" "}
                {new Date(selectedCollection.createdAt).toLocaleString()} · {selectedCollection.truncated} 条已截断
                {loadingLibrary && " · 正在读取语料…"}
              </p>
            ) : (
              <p className="text-muted-foreground py-5 text-sm">
                还没有保存的向量库。请在语料建库中导入语料并完成向量化。
              </p>
            )}
          </section>
          {tab === "analysis" && selectedCollection && (
            <>
              <section
                className="bg-card grid gap-3 rounded-xl border p-4 sm:grid-cols-2 xl:grid-cols-5"
                aria-label="分析参数"
              >
                <label htmlFor="embedding-analysis-size" className="space-y-1 text-xs">
                  分析样本量
                  <Input
                    id="embedding-analysis-size"
                    aria-label="分析样本量"
                    type="number"
                    min={3}
                    max={2048}
                    value={journal.data.draft.analysisSampleSize}
                    onChange={(e) => setLabDraft("analysisSampleSize", e.target.value)}
                  />
                </label>
                <label htmlFor="embedding-analysis-seed" className="space-y-1 text-xs">
                  随机种子
                  <Input
                    id="embedding-analysis-seed"
                    aria-label="分析随机种子"
                    type="number"
                    min={0}
                    value={journal.data.draft.analysisSeed}
                    onChange={(e) => setLabDraft("analysisSeed", e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  分组字段
                  <NativeSelect
                    className={selectClass}
                    aria-label="分析分组字段"
                    value={groupField}
                    onChange={(e) => {
                      setLabDraft("groupField", e.target.value);
                      setLabel("");
                    }}
                  >
                    {vectorMetadataFields(currentDataset?.rows ?? []).map((field) => (
                      <NativeSelectOption key={field} value={field}>
                        {field}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
                <label className="space-y-1 text-xs">
                  近邻候选范围
                  <NativeSelect
                    className={selectClass}
                    aria-label="分析近邻范围"
                    value={journal.data.draft.analysisNeighborScope}
                    onChange={(e) => setLabDraft("analysisNeighborScope", e.target.value as "full" | "sample")}
                  >
                    <NativeSelectOption value="full">全库寻找近邻</NativeSelectOption>
                    <NativeSelectOption value="sample">仅在分析样本中寻找</NativeSelectOption>
                  </NativeSelect>
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={journal.data.draft.analysisStratified}
                    onCheckedChange={(e) => setLabDraft("analysisStratified", e === true)}
                  />
                  按分组分层抽样
                </label>
              </section>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button
                  disabled={analysisStatus.running || !journal.hydrated}
                  onClick={() => {
                    setError("");
                    void requestVectorAnalysis(collectionId, analysisSettings, true).catch((e) => setError(String(e)));
                  }}
                >
                  {analysisStatus.running ? "正在分析…" : report ? "重新分析向量库" : "分析向量库"}
                </Button>
                <Button
                  variant="outline"
                  disabled={!report}
                  onClick={() => report && exportVectorJson(report, "vector-analysis.json")}
                >
                  导出分析 JSON
                </Button>
              </div>
              {analysisStatus.error && (
                <Alert variant="destructive">
                  <AlertDescription>向量库分析失败：{analysisStatus.error}</AlertDescription>
                </Alert>
              )}
              <p className="text-muted-foreground text-xs">
                分析独立于检索运行，切页后继续计算；保留最近 6 份参数化报告，可导出完整快照。
              </p>
              {report && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Metric label="向量总数" value={report.collection.count} />
                    <Metric label="重复文本" value={report.quality.duplicateTexts} />
                    <Metric
                      label="重复向量"
                      value={report.quality.duplicateVectors}
                      help="以存储后的 float32 向量逐位比较，范围为全库。"
                    />
                    <Metric label="L2 范数均值" value={report.quality.norms.mean} />
                  </div>
                  <div className="space-y-2 text-xs">
                    <p className="text-muted-foreground">
                      分析范围 {report.sampleCount} / {report.collection.count} 条 · 固定种子 {report.seed} ·{" "}
                      {report.pairCount} 对 · 用时 {(report.analysisMs / 1000).toFixed(2)} 秒
                    </p>
                    {report.warnings.map((w) => (
                      <p key={w} className="bg-muted/40 rounded-md border px-3 py-2">
                        {w}
                      </p>
                    ))}
                  </div>
                  <VectorProjection
                    report={report}
                    dataset={currentDataset ?? undefined}
                    selected={selected}
                    onSelect={setSelected}
                    selectionLines={selectionLines}
                    onSelectionChange={setSelectionLines}
                  />
                  <VectorAnalysisCharts report={report} onSelectLines={setSelectionLines} />
                  <VectorNeighborhoodTable report={report} onSelect={setSelected} />
                  {!!report.groupCoverage?.length && (
                    <details className="bg-card rounded-xl border p-4 text-xs">
                      <summary className="cursor-pointer font-medium">各分组抽样覆盖</summary>
                      <div className="mt-3 max-h-64 overflow-auto">
                        <Table unwrapped className="w-full text-left">
                          <TableHeader>
                            <TableRow>
                              <TableHead className="p-2">分组</TableHead>
                              <TableHead className="p-2">全库</TableHead>
                              <TableHead className="p-2">抽中</TableHead>
                              <TableHead className="p-2">覆盖率</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {report.groupCoverage.map((group) => (
                              <TableRow key={group.group}>
                                <TableCell className="p-2">{group.group}</TableCell>
                                <TableCell className="p-2">{group.total}</TableCell>
                                <TableCell className="p-2">{group.sampled}</TableCell>
                                <TableCell className="p-2">{(group.coverage * 100).toFixed(1)}%</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </details>
                  )}
                  {report.pairReview && (
                    <section className="bg-card space-y-3 rounded-xl border p-4">
                      <h3 className="text-sm font-medium">相似语料复核</h3>
                      <p className="text-muted-foreground text-xs">
                        {report.pairReview.scope} · 候选阈值 {report.pairReview.threshold}
                        。高相似只提供复核线索，原始语料保留。
                      </p>
                      {[
                        { title: "近重复候选", rows: report.pairReview.nearDuplicates },
                        { title: "高相似异组候选", rows: report.pairReview.crossGroup },
                      ].map((group) => (
                        <details key={group.title}>
                          <summary className="cursor-pointer text-sm">
                            {group.title} · {group.rows.length} 对
                          </summary>
                          <div className="mt-2 max-h-64 space-y-2 overflow-auto">
                            {group.rows.map((pair) => (
                              <Button
                                variant="ghost"
                                size="bare"
                                key={`${pair.lineA}-${pair.lineB}`}
                                className="interactive-card block w-full rounded-md border p-3 text-left text-xs"
                                onClick={() => {
                                  setSelectionLines([pair.lineA, pair.lineB]);
                                  setSelected(pair.lineA);
                                }}
                              >
                                源行 {pair.lineA} ↔ {pair.lineB} · {pair.score.toFixed(5)} · {pair.groupA ?? "无标签"} /{" "}
                                {pair.groupB ?? "无标签"}
                              </Button>
                            ))}
                          </div>
                        </details>
                      ))}
                    </section>
                  )}
                </>
              )}
            </>
          )}
          {tab === "search" && selectedCollection && (
            <WorkbenchSplit
              storageKey="embedding-search"
              label="调整检索参数与结果宽度"
              defaultRatio={35}
              minFirst={280}
              minSecond={360}
              className="items-start"
            >
              <section className="bg-card space-y-4 rounded-xl border p-5">
                <h2 className="font-medium">Query</h2>
                <Textarea
                  aria-label="检索 Query"
                  value={query}
                  disabled={busy}
                  onChange={(e) => setQuery(e.target.value)}
                  className="min-h-36"
                  placeholder="输入检索文本"
                />
                <div className="grid grid-cols-2 gap-3">
                  <label htmlFor="vector-top-k" className="space-y-1 text-xs">
                    Top-K
                    <Input
                      id="vector-top-k"
                      aria-label="Top-K"
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      value={topK}
                      disabled={busy}
                      onChange={(e) => setTopK(e.target.value)}
                    />
                  </label>
                  <label htmlFor="vector-threshold" className="space-y-1 text-xs">
                    最低余弦分数
                    <Input
                      id="vector-threshold"
                      aria-label="最低余弦分数"
                      type="number"
                      min={-1}
                      max={1}
                      step={0.01}
                      value={threshold}
                      disabled={busy}
                      onChange={(e) => setThreshold(e.target.value)}
                    />
                  </label>
                </div>
                <label className="block space-y-1 text-xs">
                  筛选字段
                  <NativeSelect
                    aria-label="检索筛选字段"
                    className={selectClass}
                    value={groupField}
                    disabled={busy || loadingLibrary}
                    onChange={(e) => {
                      setLabDraft("groupField", e.target.value);
                      setLabel("");
                    }}
                  >
                    {vectorMetadataFields(currentDataset?.rows ?? []).map((field) => (
                      <NativeSelectOption key={field} value={field}>
                        {field}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
                <label className="block space-y-1 text-xs">
                  分组筛选
                  <NativeSelect
                    aria-label="检索分组"
                    className={selectClass}
                    value={label}
                    disabled={busy || loadingLibrary}
                    onChange={(e) => setLabel(e.target.value)}
                  >
                    <NativeSelectOption value="">全部语料</NativeSelectOption>
                    {[
                      ...new Set(
                        currentDataset?.rows
                          .filter(
                            (row) =>
                              !groupField.startsWith("metadata.") ||
                              Object.hasOwn(row.metadata ?? {}, groupField.slice(9)),
                          )
                          .map((r) => JSON.stringify(fieldValue(r, groupField))),
                      ),
                    ]
                      .sort()
                      .map((l) => (
                        <NativeSelectOption key={l} value={l}>
                          {String(decodeFilterValue(l))}
                          {groupField.startsWith("metadata.")
                            ? ` · ${decodeFilterValue(l) === null ? "空值" : typeof decodeFilterValue(l) === "number" ? "数值" : typeof decodeFilterValue(l) === "boolean" ? "布尔" : "文本"}`
                            : ""}
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={queryTruncation}
                    disabled={busy}
                    onCheckedChange={(e) => setQueryTruncation(e === true)}
                  />
                  允许 Query 超长截断并记录
                </label>
                <Button
                  className="w-full"
                  disabled={
                    !desktop ||
                    locked ||
                    loadingLibrary ||
                    !query.trim() ||
                    !cache.models.some((c) => c.model === selectedCollection.model && c.ready)
                  }
                  onClick={search}
                >
                  <Search className="size-4" />
                  检索
                </Button>
                {!cache.models.some((c) => c.model === selectedCollection.model && c.ready) && (
                  <p className="text-muted-foreground text-xs">
                    该向量库需要 {selectedCollection.model}，请在模型管理中恢复其缓存。
                  </p>
                )}
                <p className="text-muted-foreground text-xs">
                  Query 使用建库时相同的模型和固定版本。余弦分数不是相关性概率。
                </p>
                {!!searchHistory.length && (
                  <label className="block space-y-1 text-xs">
                    检索历史
                    <NativeSelect
                      aria-label="检索历史"
                      className={selectClass}
                      value={visibleSearch?.id ?? ""}
                      onChange={(e) => {
                        const saved = searchHistory.find((item) => item.id === e.target.value);
                        if (!saved) return;
                        setHistoryId(e.target.value);
                        setQuery(saved.query);
                        setTopK(String(saved.topK));
                        setThreshold(String(saved.threshold));
                        setLabel(
                          saved.label ? JSON.stringify(saved.filterValue ?? decodeFilterValue(saved.label)) : "",
                        );
                        setLabDraft("groupField", saved.groupField ?? "label");
                        setQueryTruncation(saved.tokens > saved.usedTokens);
                      }}
                    >
                      {searchHistory.map((saved, index) => (
                        <NativeSelectOption key={saved.id ?? index} value={saved.id}>
                          {saved.createdAt ? new Date(saved.createdAt).toLocaleString() : "历史记录"} ·{" "}
                          {saved.query.slice(0, 48)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <span className="text-muted-foreground">跨库保留最近 30 次检索。</span>
                  </label>
                )}
              </section>
              <section className="min-w-0 space-y-4" aria-label="模拟检索结果">
                {visibleSearch ? (
                  <>
                    {staleSearch && (
                      <Alert>
                        <AlertDescription>
                          输入或检索参数已变化。以下是上一次 Query 的检索快照，需重新检索。
                        </AlertDescription>
                      </Alert>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm">
                        命中 {visibleSearch.result.hits.length} / 检索范围 {visibleSearch.result.searched} 条
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => exportVectorJson(visibleSearch, "vector-search.json")}
                      >
                        导出检索 JSON
                      </Button>
                    </div>
                    <p className="text-muted-foreground text-xs break-words">
                      Query：{visibleSearch.query} · 总耗时 {visibleSearch.totalMs?.toFixed(0) ?? "—"} ms · 推理{" "}
                      {visibleSearch.inferenceMs.toFixed(0)} ms · 检索 {visibleSearch.result.searchMs.toFixed(2)} ms ·{" "}
                      {visibleSearch.usedTokens} / {visibleSearch.tokens} Tokens
                      {visibleSearch.tokens > visibleSearch.usedTokens && " · Query 已截断"}
                    </p>
                    {visibleSearch.timings && (
                      <p className="text-muted-foreground text-xs">
                        缓存检查 {Number(visibleSearch.timings.cacheMs).toFixed(0)} ms · 模型加载{" "}
                        {Number(visibleSearch.timings.loadMs).toFixed(0)} ms · 分词{" "}
                        {Number(visibleSearch.timings.tokenizeMs).toFixed(0)} ms ·{" "}
                        {visibleSearch.timings.warm ? "复用内存模型" : "首次加载会话"}
                      </p>
                    )}
                    {visibleSearch.result.hits.length ? (
                      <>
                        <RetrievalScoreChart hits={visibleSearch.result.hits} threshold={visibleSearch.threshold} />
                        {visibleSearch.result.hits.length > 30 && (
                          <p className="text-muted-foreground text-xs">分数图展示前 30 条，完整命中结果见下方。</p>
                        )}
                        <div className="max-h-[520px] overflow-auto rounded-xl border">
                          <StaggerList>
                            {visibleSearch.result.hits.map((hit) => (
                              <Button
                                variant="ghost"
                                size="bare"
                                key={hit.line}
                                className={`interactive-card bg-card w-full space-y-2 border-b p-4 text-left ${selected === hit.line ? "ring-primary ring-2 ring-inset" : ""}`}
                                onClick={() => setSelected(hit.line)}
                              >
                                <span className="flex items-center justify-between gap-2 text-xs">
                                  <span>
                                    #{hit.rank} · 源行 {hit.line} · {hit.label ?? "无标签"}
                                  </span>
                                  <span className="font-mono font-medium tabular-nums">{hit.score.toFixed(5)}</span>
                                </span>
                                <span className="block text-sm leading-relaxed break-words whitespace-pre-wrap">
                                  {hit.text}
                                </span>
                              </Button>
                            ))}
                          </StaggerList>
                        </div>
                      </>
                    ) : (
                      <p className="bg-muted/30 rounded-xl border p-6 text-sm">没有满足当前分组和最低分数的结果。</p>
                    )}
                    {report && (
                      <>
                        <VectorProjection
                          report={report}
                          dataset={currentDataset ?? undefined}
                          hits={visibleSearch.result.hits}
                          query={queryPoint}
                          queryVector={visibleSearch.vector}
                          selectionLines={selectionLines}
                          onSelectionChange={setSelectionLines}
                          selected={selected}
                          onSelect={setSelected}
                        />
                      </>
                    )}
                    {analysisStatus.running && (
                      <p role="status" className="text-muted-foreground text-xs">
                        正在独立生成空间投影，可继续检索。
                      </p>
                    )}
                    {analysisStatus.error && (
                      <Alert>
                        <AlertDescription>检索已成功，空间分析未完成：{analysisStatus.error}</AlertDescription>
                      </Alert>
                    )}
                  </>
                ) : (
                  <div className="bg-muted/20 rounded-xl border p-8 text-sm">
                    输入 Query 并检索后，在这里查看排名、相似度分布和空间投影。
                  </div>
                )}
              </section>
            </WorkbenchSplit>
          )}
          {!!selectionLines.length && currentDataset && (
            <section className="bg-card space-y-3 rounded-xl border p-4" aria-label="图表选中语料">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">图表选中 {selectionLines.length} 条语料</h3>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    exportVectorJson(
                      currentDataset.rows
                        .filter((row) => selectionLines.includes(row.line))
                        .map(({ vector: _vector, ...row }) => row),
                      "selected-corpus.json",
                    )
                  }
                >
                  导出选中语料
                </Button>
              </div>
              {selectionLines.length > 200 && (
                <p className="text-muted-foreground text-xs">
                  列表显示前 200 条选中语料，导出包含全部 {selectionLines.length} 条。
                </p>
              )}
              <div className="max-h-80 space-y-2 overflow-auto">
                {currentDataset.rows
                  .filter((row) => selectionLines.includes(row.line))
                  .slice(0, 200)
                  .map((row) => (
                    <Button
                      variant="ghost"
                      size="bare"
                      key={row.line}
                      className="interactive-card block w-full rounded-md border p-3 text-left text-sm"
                      onClick={() => setSelected(row.line)}
                    >
                      <span className="text-muted-foreground mb-1 block text-xs">
                        源行 {row.line} · {row.label ?? "无标签"} · {row.documentId ?? "无文档 ID"}
                      </span>
                      {row.text}
                    </Button>
                  ))}
              </div>
            </section>
          )}
          {selectedRow && (
            <section className="bg-card space-y-2 rounded-xl border p-4" aria-label="选中语料详情">
              <h3 className="text-sm font-medium">
                源行 {selectedRow.line} · {selectedRow.label ?? "无标签"} · {selectedRow.usedTokens} /{" "}
                {selectedRow.tokens} Tokens{selectedRow.usedTokens < selectedRow.tokens && " · 已截断"}
              </h3>
              <pre className="max-h-64 overflow-auto text-sm break-words whitespace-pre-wrap">{selectedRow.text}</pre>
              {!!selectedRow.metadata && (
                <p className="text-muted-foreground font-mono text-xs break-all">
                  {JSON.stringify(selectedRow.metadata)}
                </p>
              )}
              <p className="text-muted-foreground text-xs">可通过顶部文本共享，将选中语料传递到其他 NLP 实验室。</p>
            </section>
          )}
        </div>
      )}
      <AlertDialog
        open={!!deletePlan}
        onOpenChange={(open) => {
          if (!open) setDeletePlan(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除影响范围</AlertDialogTitle>
            <AlertDialogDescription>
              {deletePlan && "model" in deletePlan
                ? `删除 ${deletePlan.model.model} 的 ${deletePlan.model.files.length} 个缓存文件，共 ${(deletePlan.model.bytes / 1048576).toFixed(1)} MiB。现有向量库保留；再次计算 Query 或文本对比前需要重新下载模型。`
                : deletePlan && "collection" in deletePlan
                  ? `删除向量库「${deletePlan.collection.name}」及其 ${deletePlan.collection.count} 条文本、标签和向量，无法撤销。模型缓存保留。`
                  : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody>
            {deletePlan && "model" in deletePlan && (
              <ul className="max-h-48 space-y-1 overflow-auto text-xs">
                {deletePlan.model.files.map((file) => (
                  <li key={file} className="break-all">
                    {file}
                  </li>
                ))}
              </ul>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction disabled={locked} onClick={confirmDelete}>
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
