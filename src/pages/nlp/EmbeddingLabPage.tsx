import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { LabModeTabs } from "@/components/layout/LabModeTabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { SlotArt } from "@/components/layout/state-art";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmbeddingBuildPanel } from "@/components/nlp/EmbeddingBuildPanel";
import { EmbeddingLabelDiagnostics } from "@/components/nlp/EmbeddingLabelDiagnostics";
import { MetricHeading } from "@/components/nlp/EmbeddingMetricHelp";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import { RetrievalExplorer } from "@/components/nlp/RetrievalExplorer";
import { Metric, VectorAnalysisCharts, VectorNeighborhoodTable, VectorProjection } from "@/components/nlp/VectorCharts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import {
  DataGridColumns,
  DataGridCell,
  DataGridHead,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { listVectorCollections, removeVectorCollection } from "@/lib/vector-pages";
import { EMBEDDING_PROTOCOL } from "@/lib/nlp-embedding";
import { STATE_COPY } from "@/lib/state-copy";
import {
  analysisKey,
  invalidateVectorAnalysis,
  requestVectorAnalysis,
  useVectorAnalysisStatus,
  type AnalysisSettings,
} from "@/lib/nlp-embedding-analysis";
import { createEmbeddingCollection } from "@/lib/nlp-embedding-batch";
import {
  cancelEmbeddingLabTask,
  flushEmbeddingExperiments,
  labTaskProgress,
  loadEmbeddingExperiments,
  runEmbeddingLabTask,
  setLabDraft,
  setLabTaskCommitting,
  setLabTaskDetail,
  updateEmbeddingExperiments,
  useEmbeddingExperiments,
  useEmbeddingLabTask,
  type LabDraft,
} from "@/lib/nlp-embedding-experiments";
import { getEmbeddingModelOptions, useEmbeddingModels, useEmbeddingOwner } from "@/lib/nlp-embedding-models";
import { useNlpResource } from "@/lib/nlp-resources";
import {
  exportVectorJson,
  parseVectorCorpus,
  VECTOR_TEXT_LIMIT,
  vectorMetadataFields,
  type VectorCollection,
  type VectorDataset,
} from "@/lib/nlp-vector-lab";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { readVectorPages } from "@/lib/vector-pages";
import { isTauri } from "@tauri-apps/api/core";
import { Download, RefreshCw, Trash2 } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";

type Tab = LabDraft["tab"];
const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";
const tabs: { value: Tab; label: string }[] = [
  { value: "build", label: "向量建库" },
  { value: "analysis", label: "向量库分析" },
  { value: "search", label: "检索探索" },
];

export default function EmbeddingLabPage() {
  const desktop = isTauri();
  const { text, setText, secondaryText: query, setSecondaryText: setQuery } = useNlpWorkspace("/nlp/embedding");
  const cache = useEmbeddingModels();
  const owner = useEmbeddingOwner();
  const journal = useEmbeddingExperiments();
  const task = useEmbeddingLabTask();
  const { tab, model, format, name, filename, truncation, collectionId, groupField } = journal.data.draft;
  const setTab = (value: Tab) => setLabDraft("tab", value);
  const setFormat = (value: "lines" | "jsonl") => setLabDraft("format", value);
  const setName = (value: string) => setLabDraft("name", value);
  const setFilename = (value: string) => setLabDraft("filename", value);
  const setCollectionId = (value: string | ((current: string) => string)) => setLabDraft("collectionId", value);
  const setLabel = (value: string) => setLabDraft("label", value);
  const [collections, setCollections] = useState<VectorCollection[]>([]);
  const [dataset, setDataset] = useState<VectorDataset | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const { detail, progress, running: busy, committing } = task;
  const setDetail = setLabTaskDetail,
    setCommitting = setLabTaskCommitting;
  const [loadingLibrary, setLoadingLibrary] = useState(() => Boolean(collectionId) && desktop);
  const [error, setError] = useState("");
  const [deletePlan, setDeletePlan] = useState<{ collection: VectorCollection } | null>(null);
  const mounted = useRef(true);
  const pendingLocate = useRef<{ id: string; line: number } | null>(null);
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
    const values = await listVectorCollections();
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
  const [previousLibrary, setPreviousLibrary] = useState({ collectionId, desktop });
  if (previousLibrary.collectionId !== collectionId || previousLibrary.desktop !== desktop) {
    setPreviousLibrary({ collectionId, desktop });
    setSelected(null);
    setSelectionLines([]);
    setDataset(null);
    setLoadingLibrary(Boolean(collectionId) && desktop);
  }
  useEffect(() => {
    let active = true;
    if (!collectionId || !desktop) {
      return;
    }
    const controller = new AbortController();
    void readVectorPages(collectionId, controller.signal)
      .then((value) => {
        if (active) {
          setDataset(value);
          if (pendingLocate.current?.id === collectionId) {
            setSelected(pendingLocate.current.line);
            pendingLocate.current = null;
          }
        }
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
  const selectedRow = currentDataset?.rows.find((r) => r.line === selected);
  useNlpResource({
    source: "Embedding 向量库分析报告",
    kind: "json",
    filename: "vector-analysis.json",
    enabled: !!report,
    getText: () => (report ? JSON.stringify(report, null, 2) : ""),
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
      const saved = await createEmbeddingCollection({
        rows: input.rows,
        model: effectiveModel,
        name: buildName,
        source: buildSource,
        allowTruncation: truncation,
        signal,
        progress: onProgress,
        executionDevice: journal.data.draft.executionDevice,
        committing: () => setCommitting(true),
      });
      setCollectionId(saved.id);
      setTab("analysis");
      if (mounted.current) await refreshCollections();
      setDetail(`已保存「${saved.name}」· ${saved.count} 条${saved.truncated ? ` · ${saved.truncated} 条已截断` : ""}`);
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
      await removeVectorCollection(plan.collection.id, plan.collection.count);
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
    });
  }
  return (
    <PageShell wide>
      <ToolPageHead
        title="Embedding 实验室"
        help="语料和 Query 在本机推理；向量库会保存原文、标签、源行与模型版本。"
        actions={<NlpShareButton />}
      />
      <div className="mb-4">
        <LabModeTabs
          label="Embedding 实验模式"
          value={tab === "evaluation" ? "search" : tab === "models" ? "build" : tab}
          options={tabs}
          onChange={setTab}
        />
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
      {(tab === "models" || tab === "build") && (
        <div className="embedding-setup-workspace">
          <div className="space-y-4">
            <EmbeddingBuildPanel
              draft={journal.data.draft}
              text={text}
              parsed={parsed}
              cachedModels={cachedModels}
              effectiveModel={effectiveModel}
              desktop={desktop}
              locked={locked}
              onTextChange={setText}
              onImport={importFile}
              onBuild={build}
            />
          </div>
        </div>
      )}
      {(tab === "search" || tab === "evaluation") && (
        <RetrievalExplorer
          collections={collections}
          executionDevice={journal.data.draft.executionDevice}
          queryText={query}
          onQueryChange={setQuery}
          onLocate={(id, line) => {
            pendingLocate.current = id !== collectionId ? { id, line } : null;
            setCollectionId(id);
            setSelected(line);
            setTab("analysis");
            void requestVectorAnalysis(id, analysisSettings).catch((e) => setError(String(e)));
          }}
        />
      )}
      {tab === "analysis" && (
        <div className="space-y-4">
          <Card as="section" className="space-y-3 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-60 flex-1 space-y-2 text-xs">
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
                      encodingProtocol: currentDataset.collection.embeddingConfig?.protocol ?? EMBEDDING_PROTOCOL,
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
                {new Date(selectedCollection.createdAt).toLocaleString()}
                {selectedCollection.truncated > 0 && ` · ${selectedCollection.truncated} 条已截断`}
                {loadingLibrary && " · 正在读取语料…"}
              </p>
            ) : (
              <EmptyState
                className="py-6"
                illustration={<SlotArt className="w-[160px]" />}
                title={STATE_COPY.unconfigured.title}
                description="先在「向量建库」导入语料并完成向量化。"
                quote={STATE_COPY.unconfigured.quote}
                quoteBy={STATE_COPY.unconfigured.quoteBy}
                action={
                  <Button size="sm" variant="outline" onClick={() => setTab("build")}>
                    {STATE_COPY.unconfigured.action}
                  </Button>
                }
              />
            )}
          </Card>
          {tab === "analysis" && selectedCollection && (
            <>
              <Card as="section" className="responsive-fields p-4" aria-label="分析参数">
                <label htmlFor="embedding-analysis-size" className="space-y-2 text-xs">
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
                <label htmlFor="embedding-analysis-seed" className="space-y-2 text-xs">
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
                <label className="space-y-2 text-xs">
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
                <label className="space-y-2 text-xs">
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
              </Card>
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
              <p className="text-muted-foreground text-xs">分析独立运行，切页后继续计算；当前结果可导出。</p>
              {report && (
                <>
                  <div className="responsive-fields">
                    <Metric label="向量总数" metric="count" value={report.collection.count} />
                    <Metric label="重复文本" metric="duplicateText" value={report.quality.duplicateTexts} />
                    <Metric
                      label="重复向量"
                      metric="duplicateVector"
                      value={report.quality.duplicateVectors}
                      help="以存储后的 float32 向量逐位比较，范围为全库。"
                    />
                    <Metric label="L2 范数均值" metric="norm" value={report.quality.norms.mean} />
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
                  <VectorAnalysisCharts
                    report={report}
                    onSelectLines={setSelectionLines}
                    projection={
                      <VectorProjection
                        report={report}
                        dataset={currentDataset ?? undefined}
                        selected={selected}
                        onSelect={setSelected}
                        selectionLines={selectionLines}
                        onSelectionChange={setSelectionLines}
                      />
                    }
                  />
                  <VectorNeighborhoodTable report={report} onSelect={setSelected} />
                  <EmbeddingLabelDiagnostics
                    key={`${report.collection.id}:${report.seed}:${report.analysisMs}`}
                    report={report}
                    dataset={currentDataset ?? undefined}
                    onSelectLines={setSelectionLines}
                  />
                  {!report.labelProfile && !!report.groupCoverage?.length && (
                    <Card as="details" className="p-4 text-xs">
                      <summary className="cursor-pointer font-medium">各分组抽样覆盖</summary>
                      <DataGridScrollRegion label="各分组抽样覆盖，可键盘滚动" className="mt-3 max-h-64">
                        <DataGridRecords
                          unwrapped
                          aria-label="各分组抽样覆盖"
                          className="w-full text-left"
                          records={report.groupCoverage.map((group, __gridIndex) => {
                            return {
                              id: String(group.group),
                              cells: [
                                <DataGridHead scope="row" className="h-auto p-2 font-normal">
                                  {group.group}
                                </DataGridHead>,
                                <DataGridCell className="p-2">{group.total}</DataGridCell>,
                                <DataGridCell className="p-2">{group.sampled}</DataGridCell>,
                                <DataGridCell className="p-2">{(group.coverage * 100).toFixed(1)}%</DataGridCell>,
                              ],
                              renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                            };
                          })}
                          header={
                            <>
                              <DataGridColumns
                                headClassName="p-2"
                                labels={[
                                  "分组",
                                  "全库",
                                  "抽中",
                                  <MetricHeading metric="sampleCoverage">覆盖率</MetricHeading>,
                                ]}
                              />
                            </>
                          }
                        />
                      </DataGridScrollRegion>
                    </Card>
                  )}
                  {report.pairReview && (
                    <Card as="section" className="space-y-3 p-4">
                      <h3 className="text-sm font-semibold">相似语料复核</h3>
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
                    </Card>
                  )}
                </>
              )}
            </>
          )}
          {!!selectionLines.length && currentDataset && (
            <Card as="section" className="space-y-3 p-4" aria-label="图表选中语料">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">图表选中 {selectionLines.length} 条语料</h3>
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
            </Card>
          )}
          {selectedRow && (
            <Card as="section" className="space-y-2 p-4" aria-label="选中语料详情">
              <h3 className="text-sm font-semibold">
                源行 {selectedRow.line} · {selectedRow.label ?? "无标签"} · {selectedRow.usedTokens} /{" "}
                {selectedRow.tokens} Tokens{selectedRow.usedTokens < selectedRow.tokens && " · 已截断"}
              </h3>
              <pre className="max-h-64 overflow-auto text-sm break-words whitespace-pre-wrap">{selectedRow.text}</pre>
              {!!selectedRow.metadata && (
                <p className="text-muted-foreground font-mono text-xs break-all">
                  {JSON.stringify(selectedRow.metadata)}
                </p>
              )}
            </Card>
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
              {deletePlan
                ? `删除向量库「${deletePlan.collection.name}」及其 ${deletePlan.collection.count} 条文本、标签和向量，无法撤销。模型缓存保留。`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>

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
