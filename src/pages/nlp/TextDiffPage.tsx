import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, Copy, Play, Square } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { EmbeddingComparison } from "@/components/nlp/EmbeddingComparison";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { useNlpResource } from "@/lib/nlp-resources";
import { compareText, compareTokens, type DiffPart, type DiffGranularity } from "@/lib/nlp-diff";
import { createTextPatch, diffChangeGroups, visibleDiffWhitespace } from "@/lib/nlp-diff-presentation";
import { encodeTokens, listTokenizers } from "@/lib/tauri-commands";
import type { TokenizerInfo } from "@/types/nlp";
import {
  DEFAULT_METRIC_OPTIONS,
  type MetricMode,
  type TextMetricOptions,
  type TextMetricReport,
} from "@/lib/nlp-text-metrics";
import { runTextMetrics } from "@/lib/nlp-text-metrics-client";
import { SingleGenerationEvaluation } from "@/components/nlp/SingleGenerationEvaluation";

export default function TextDiffPage() {
  const { text, setText, secondaryText: after, setSecondaryText: setAfter } = useNlpWorkspace("/nlp/diff");
  const [tab, setTab] = useState<"alignment" | MetricMode | "embedding" | "generation">("alignment");
  const [granularity, setGranularity] = useState<DiffGranularity>("line");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [models, setModels] = useState<TokenizerInfo[]>([]);
  const [model, setModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [special, setSpecial] = useState(false);
  const [tokenResult, setTokenResult] = useState<{
    parts: DiffPart[];
    error: string;
    input?: { before: string; after: string; model: string; special: boolean };
  }>({ parts: [], error: "" });
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"inline" | "split">("inline");
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [showWhitespace, setShowWhitespace] = useState(false);
  const [notice, setNotice] = useState("");
  const [patchError, setPatchError] = useState("");
  const [changeIndex, setChangeIndex] = useState(-1);
  useEffect(() => {
    if (tab !== "alignment" || granularity !== "token") return;
    let current = true;
    void listTokenizers()
      .then((items) => {
        if (!current) return;
        setModels(items);
        setModelError("");
        setModel((previous) => (items.some((item) => item.model === previous) ? previous : (items[0]?.model ?? "")));
      })
      .catch((cause) => {
        if (current) setModelError(String(cause));
      });
    return () => {
      current = false;
    };
  }, [granularity, tab]);
  useEffect(() => {
    if (tab !== "alignment" || granularity !== "token") return;
    let current = true;
    setTokenResult({ parts: [], error: "" });
    setBusy(Boolean(model));
    if (!model) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if ([text, after].some((value) => new TextEncoder().encode(value).length > 65536))
            throw new Error("Token 比较每侧最多支持 64 KiB，请缩小输入文本。");
          const [left, right] = await Promise.all([
            encodeTokens(model, text, special),
            encodeTokens(model, after, special),
          ]);
          if (current)
            setTokenResult({
              parts: compareTokens(left.tokens, right.tokens),
              error: "",
              input: { before: text, after, model, special },
            });
        } catch (cause) {
          if (current) setTokenResult({ parts: [], error: String(cause) });
        } finally {
          if (current) setBusy(false);
        }
      })();
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, after, granularity, model, special, tab]);
  const textResult = useMemo(() => {
    if (tab !== "alignment" || granularity === "token") return { parts: [], error: "" };
    try {
      return { parts: compareText(text, after, { granularity, ignoreWhitespace, ignoreCase }), error: "" };
    } catch (error) {
      return { parts: [], error: error instanceof Error ? error.message : String(error) };
    }
  }, [text, after, granularity, ignoreWhitespace, ignoreCase, tab]);
  const result = granularity === "token" ? tokenResult : textResult;
  const unit = { line: "行", word: "词片段", character: "字素簇", token: "Token" }[granularity];
  const count = (kind: string) =>
    result.parts.filter((part) => part.kind === kind).reduce((total, part) => total + part.count, 0);
  const changes = diffChangeGroups(result.parts);
  const alignmentReady =
    tab === "alignment" &&
    !result.error &&
    Boolean(text || after) &&
    (granularity !== "token" ||
      (!busy &&
        tokenResult.input?.before === text &&
        tokenResult.input.after === after &&
        tokenResult.input.model === model &&
        tokenResult.input.special === special));
  const getAlignmentJson = useCallback(
    () =>
      alignmentReady
        ? JSON.stringify(
            {
              schemaVersion: "nlp-text-alignment/v1",
              input: { before: text, after },
              parameters: {
                granularity,
                unit,
                ignoreWhitespace: granularity === "token" ? false : ignoreWhitespace,
                ignoreCase: granularity === "token" ? false : ignoreCase,
                tokenizer: granularity === "token" ? { model, addSpecialTokens: special } : null,
              },
              methods: {
                alignment: "Longest common subsequence; insert/delete with equal runs",
                comparison:
                  granularity === "token"
                    ? "Actual tokenizer vocabulary ID and special-token status; text fields display vocabulary pieces"
                    : "Intl.Segmenter zh for word/grapheme, LF-delimited lines; equality optionally lowercases and removes whitespace",
                sourcePreservation:
                  "input holds exact original strings; equal beforeText preserves ignored left formatting",
              },
              counts: Object.fromEntries(
                ["equal", "insert", "delete"].map((kind) => [
                  kind,
                  result.parts.filter((part) => part.kind === kind).reduce((total, part) => total + part.count, 0),
                ]),
              ),
              parts: result.parts,
            },
            null,
            2,
          )
        : "",
    [alignmentReady, text, after, granularity, unit, ignoreWhitespace, ignoreCase, model, special, result.parts],
  );
  useNlpResource({
    source: "对齐差异结果",
    kind: "json",
    filename: "text-alignment.json",
    description: "原始 A/B 输入、比较参数、相同/增删片段与单位计数；Token 模式仅注册完成的实际结果",
    getText: getAlignmentJson,
    enabled: alignmentReady,
  });
  const getPatch = useCallback(() => createTextPatch(text, after), [text, after]);
  useNlpResource({
    source: "原文 Unified Patch",
    filename: "text-comparison.patch",
    description: "当前原始 A/B 的可应用补丁，独立于忽略空白、大小写等显示选项",
    getText: getPatch,
    enabled: Boolean(text || after) && text.length <= 64000 && after.length <= 64000,
  });
  const display = (value: string) => (showWhitespace ? visibleDiffWhitespace(value) : value);
  const navigateChange = (direction: number) => {
    const next = (((changeIndex + direction) % changes.length) + changes.length) % changes.length;
    setChangeIndex(next);
    document
      .getElementById(`diff-change-${changes[next].index}`)
      ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  };
  const exportPatch = async (download: boolean) => {
    setPatchError("");
    setNotice("");
    try {
      const patch = createTextPatch(text, after);
      if (download) {
        const url = URL.createObjectURL(new Blob([patch], { type: "text/x-diff;charset=utf-8" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "text-comparison.patch";
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice("已导出原始文本的 Unified Patch。");
      } else {
        await navigator.clipboard.writeText(patch);
        setNotice("已复制原始文本的 Unified Patch。");
      }
    } catch (cause) {
      setPatchError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  useEffect(() => {
    setChangeIndex(-1);
    setNotice("");
    setPatchError("");
  }, [text, after, granularity, ignoreCase, ignoreWhitespace, model, special]);
  const renderPart = (part: DiffPart, index: number, side?: "before" | "after") => {
    if ((side === "before" && part.kind === "insert") || (side === "after" && part.kind === "delete")) return null;
    const value = side === "before" ? (part.beforeText ?? part.text) : part.text;
    const title = `${part.kind === "insert" ? "新增" : part.kind === "delete" ? "删除" : "相同"}${part.tokenIds ? ` · Token IDs: ${part.tokenIds.join(", ")}` : ""}`;
    return part.kind === "insert" ? (
      <ins key={index} className="diff-added" title={title}>
        {display(value)}
      </ins>
    ) : part.kind === "delete" ? (
      <del key={index} className="diff-removed" title={title}>
        {display(value)}
      </del>
    ) : (
      <span key={index} title={part.tokenIds ? title : undefined}>
        {display(value)}
      </span>
    );
  };
  return (
    <PageShell wide>
      <ToolPageHead title="文本对比实验室" actions={<NlpShareButton />} />
      <WorkbenchSplit
        storageKey="text-diff"
        label="调整输入与对比结果宽度"
        defaultRatio={34}
        minFirst={340}
        minSecond={480}
        className="items-start"
      >
        <StaggerList
          className="grid gap-4 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto lg:pr-1"
          itemClassName="min-w-0"
        >
          <section
            data-focus-region="文本 A"
            aria-label="文本 A 输入区"
            tabIndex={-1}
            className="bg-card space-y-3 rounded-xl border p-5"
          >
            <Field
              id="diff-before"
              label="文本 A"
              description={`${Array.from(text).length.toLocaleString()} 字符 · ${text ? text.split(/\r\n|\r|\n/).length : 0} 行`}
            >
              <Textarea
                id="diff-before"
                value={text}
                onChange={(event) => setText(event.target.value)}
                className="h-[clamp(8rem,30dvh,36rem)] min-h-24 resize-y font-mono"
              />
            </Field>
          </section>
          <section
            data-focus-region="文本 B"
            aria-label="文本 B 输入区"
            tabIndex={-1}
            className="bg-card space-y-3 rounded-xl border p-5"
          >
            <Field
              id="diff-after"
              label="文本 B"
              description={`${Array.from(after).length.toLocaleString()} 字符 · ${after ? after.split(/\r\n|\r|\n/).length : 0} 行`}
            >
              <Textarea
                id="diff-after"
                value={after}
                onChange={(event) => setAfter(event.target.value)}
                className="h-[clamp(8rem,30dvh,36rem)] min-h-24 resize-y font-mono"
              />
            </Field>
          </section>
        </StaggerList>
        <Tabs
          value={tab}
          onValueChange={(next) => setTab(next as typeof tab)}
          data-focus-region="对比操作"
          tabIndex={-1}
          className="min-w-0 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto lg:pr-1"
          aria-label="对比操作与结果"
        >
          <div className="mb-4 flex flex-wrap justify-end gap-2 border-b pb-3">
            <Button size="sm" variant="outline" onClick={() => void exportPatch(false)}>
              <Copy className="size-4" />
              复制 Patch
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-workbench-command="save"
              aria-keyshortcuts="Control+S"
              title="导出 Patch（Ctrl+S）"
              onClick={() => void exportPatch(true)}
            >
              <Download className="size-4" />
              导出 Patch
            </Button>
          </div>

          <TabsList
            className="bg-background sticky top-0 z-10 flex flex-wrap gap-1 rounded-xl border p-1.5"
            aria-label="对比方法"
          >
            {(
              [
                { value: "alignment", label: "对齐差异" },
                { value: "distance", label: "距离度量" },
                { value: "distribution", label: "分布表征" },
                { value: "embedding", label: "语义表征" },
                { value: "generation", label: "BLEU / ROUGE" },
              ] as const
            ).map((item) => (
              <TabsTrigger key={item.value} value={item.value}>
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="generation" forceMount hidden={tab !== "generation"}>
            <SingleGenerationEvaluation candidate={text} reference={after} />
          </TabsContent>
          {(tab === "distance" || tab === "distribution") && (
            <TabsContent value={tab}>
              <TextMetricsPanel before={text} after={after} mode={tab} />
            </TabsContent>
          )}
          {tab === "embedding" && (
            <TabsContent value="embedding" className="mt-5">
              <EmbeddingComparison left={text} right={after} />
            </TabsContent>
          )}
          {tab === "alignment" && (
            <TabsContent value="alignment" className="bg-card mt-5 space-y-4 rounded-xl border p-5">
              <div className="flex flex-wrap items-center gap-4">
                <NativeSelect
                  aria-label="比较粒度"
                  value={granularity}
                  onChange={(event) => setGranularity(event.target.value as DiffGranularity)}
                  className="bg-background rounded-md border px-3 py-2 text-sm"
                >
                  <NativeSelectOption value="line">按行</NativeSelectOption>
                  <NativeSelectOption value="word">按词</NativeSelectOption>
                  <NativeSelectOption value="character">按字符</NativeSelectOption>
                  <NativeSelectOption value="token">按 Token</NativeSelectOption>
                </NativeSelect>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    disabled={granularity === "token"}
                    checked={ignoreWhitespace}
                    onCheckedChange={(event) => setIgnoreWhitespace(event === true)}
                  />
                  忽略空白
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    disabled={granularity === "token"}
                    checked={ignoreCase}
                    onCheckedChange={(event) => setIgnoreCase(event === true)}
                  />
                  忽略大小写
                </label>
                <Button
                  variant="outline"
                  onClick={() => {
                    setText(after);
                    setAfter(text);
                  }}
                >
                  交换两侧
                </Button>
                <Button variant="outline" onClick={() => setAfter(text)}>
                  复制文本 A 到 B
                </Button>
              </div>
              {granularity === "token" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <NativeSelect
                      aria-label="差异 Tokenizer"
                      className="bg-background rounded-md border px-3 py-2 text-sm"
                      value={model}
                      onChange={(event) => setModel(event.target.value)}
                    >
                      {!models.length && <NativeSelectOption value="">请先在分词实验室缓存模型</NativeSelectOption>}
                      {models.map((item) => (
                        <NativeSelectOption key={item.model} value={item.model}>
                          {item.model}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={special} onCheckedChange={(event) => setSpecial(event === true)} />
                      添加特殊 Token
                    </label>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    按同一词表中的 ID 比较，结果显示词表片段，悬停查看
                    ID；原始文本保留在输入区。片段可能包含字节编码标记，不作为原文拼接。此模式禁用忽略空白/大小写，避免改变分词边界。特殊
                    Token 使用分词器后处理配置。
                  </p>
                  {modelError && (
                    <Alert>
                      <AlertDescription>{modelError}</AlertDescription>
                    </Alert>
                  )}
                  {busy && (
                    <p role="status" className="text-sm">
                      正在比较 Token…
                    </p>
                  )}
                </div>
              )}
              <p className="text-muted-foreground text-xs">
                忽略空白只影响比较键，保留当前粒度边界；分栏保留两侧各自原文。Patch
                始终按原始文本生成，包含被忽略的空白和大小写差异。
              </p>
              {notice && (
                <p role="status" className="text-muted-foreground text-sm">
                  {notice}
                </p>
              )}
              {patchError && (
                <Alert variant="destructive">
                  <AlertDescription>{patchError}</AlertDescription>
                </Alert>
              )}
              {result.error ? (
                <Alert variant="destructive">
                  <AlertDescription>{result.error}</AlertDescription>
                </Alert>
              ) : granularity === "token" && !alignmentReady ? (
                <p role="status" className="text-muted-foreground text-sm">
                  {busy ? "正在比较 Token…" : "选择已缓存的 Tokenizer 后查看比较结果。"}
                </p>
              ) : (
                <>
                  <div className="bg-muted/35 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap gap-4">
                      <span className="text-success">
                        新增 {count("insert")} {unit}
                      </span>
                      <span className="text-destructive">
                        删除 {count("delete")} {unit}
                      </span>
                      <span>
                        相同 {count("equal")} {unit}
                      </span>
                    </div>
                    <span className="text-muted-foreground text-xs">{changes.length} 处变更</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="bg-muted/50 inline-flex rounded-lg border p-1" role="group" aria-label="差异视图">
                        <Button
                          size="sm"
                          variant={view === "inline" ? "secondary" : "ghost"}
                          aria-pressed={view === "inline"}
                          onClick={() => setView("inline")}
                        >
                          内联
                        </Button>
                        <Button
                          size="sm"
                          variant={view === "split" ? "secondary" : "ghost"}
                          aria-pressed={view === "split"}
                          onClick={() => setView("split")}
                        >
                          分栏
                        </Button>
                      </div>
                      <label className="flex items-center gap-2 text-xs">
                        <Checkbox checked={onlyChanges} onCheckedChange={(event) => setOnlyChanges(event === true)} />
                        仅看变化
                      </label>
                      <label className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={showWhitespace}
                          onCheckedChange={(event) => setShowWhitespace(event === true)}
                        />
                        显示空白符
                      </label>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!changes.length}
                        onClick={() => navigateChange(-1)}
                        aria-label="上一处变更"
                      >
                        <ArrowUp className="size-4" />
                      </Button>
                      <span className="text-muted-foreground min-w-12 text-center font-mono text-xs">
                        {changeIndex < 0 ? "—" : changeIndex + 1} / {changes.length}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!changes.length}
                        onClick={() => navigateChange(1)}
                        aria-label="下一处变更"
                      >
                        <ArrowDown className="size-4" />
                      </Button>
                    </div>
                  </div>
                  {showWhitespace && (
                    <p className="text-muted-foreground text-xs">
                      · 空格 / ⇥ 制表符 / ␍ 回车 / ↵ 换行；这些符号仅用于显示。
                    </p>
                  )}
                  <div
                    aria-label="文本差异结果"
                    data-focus-region="对比结果"
                    tabIndex={-1}
                    className="bg-background max-h-[60dvh] min-h-28 overflow-auto rounded-lg border font-mono text-sm leading-relaxed break-words whitespace-pre-wrap"
                  >
                    {view === "inline" ? (
                      <div className="p-4">
                        {result.parts.map((part, index) => (
                          <span
                            key={index}
                            id={`diff-change-${index}`}
                            className={
                              changes[changeIndex]?.index === index
                                ? "outline-2 outline-offset-2 outline-current"
                                : undefined
                            }
                          >
                            {part.kind === "equal" && onlyChanges ? (
                              <span className="bg-muted text-muted-foreground my-2 block rounded px-2 py-1 text-xs">
                                … {part.count} {unit}相同 …
                              </span>
                            ) : (
                              renderPart(part, index)
                            )}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <>
                        <div className="bg-muted/60 sticky top-0 z-10 grid grid-cols-2 border-b font-sans text-xs font-medium">
                          <div className="border-r px-4 py-2">文本 A · 删除标记</div>
                          <div className="px-4 py-2">文本 B · 新增标记</div>
                        </div>
                        {result.parts.map((part, index) => {
                          if (part.kind === "insert" && result.parts[index - 1]?.kind === "delete") return null;
                          if (part.kind === "equal" && onlyChanges)
                            return (
                              <div
                                key={index}
                                className="bg-muted/30 text-muted-foreground px-4 py-2 text-center text-xs"
                              >
                                … {part.count} {unit}相同 …
                              </div>
                            );
                          const right =
                            part.kind === "delete" && result.parts[index + 1]?.kind === "insert"
                              ? result.parts[index + 1]
                              : part;
                          return (
                            <div
                              key={index}
                              id={`diff-change-${index}`}
                              className={`grid grid-cols-2 border-b last:border-b-0 ${changes[changeIndex]?.index === index ? "outline-2 -outline-offset-2 outline-current" : ""}`}
                            >
                              <div aria-label={`原文片段 ${index + 1}`} className="min-w-0 border-r p-4">
                                {renderPart(part, index, "before")}
                              </div>
                              <div aria-label={`修改后片段 ${index + 1}`} className="min-w-0 p-4">
                                {renderPart(right, index, "after")}
                              </div>
                            </div>
                          );
                        })}
                      </>
                    )}
                    {!text && !after && <p className="text-muted-foreground px-4 pb-4">输入两份文本后查看差异。</p>}
                    {alignmentReady && !changes.length && (
                      <p className="text-muted-foreground border-t px-4 py-3 font-sans text-xs">
                        当前比较设置下没有差异。
                      </p>
                    )}
                  </div>
                </>
              )}
            </TabsContent>
          )}
        </Tabs>
      </WorkbenchSplit>
    </PageShell>
  );
}

const metricNumber = (value: number | null | undefined, digits = 4) =>
  value == null ? "未定义" : value.toLocaleString("en-US", { maximumFractionDigits: digits });
const metricPercent = (value: number | null | undefined) => (value == null ? "未定义" : `${(value * 100).toFixed(2)}%`);
const unitNames = { codepoint: "Unicode 码点", grapheme: "字素簇", word: "词" };

function TextMetricsPanel({ before, after, mode }: { before: string; after: string; mode: MetricMode }) {
  const [options, setOptions] = useState<TextMetricOptions>({ ...DEFAULT_METRIC_OPTIONS });
  const [report, setReport] = useState<TextMetricReport | null>(null);
  const [snapshot, setSnapshot] = useState<{ report: TextMetricReport; computedAt: string } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [featureSort, setFeatureSort] = useState<"delta" | "contribution" | "frequency">("delta");
  const [visible, setVisible] = useState(50);
  const snapshotFresh =
    snapshot?.report.input.before.source === before &&
    snapshot.report.input.after.source === after &&
    snapshot.report.mode === mode &&
    JSON.stringify(snapshot.report.parameters) === JSON.stringify(options);
  const getMetricsJson = useCallback(
    () =>
      snapshot
        ? JSON.stringify(
            {
              ...snapshot.report,
              snapshot: { computedAt: snapshot.computedAt, status: snapshotFresh ? "current" : "historical" },
            },
            null,
            2,
          )
        : "",
    [snapshot, snapshotFresh],
  );
  useNlpResource({
    source: `${snapshot?.report.mode === "distribution" ? "分布表征" : "距离度量"}实验结果`,
    kind: "json",
    filename: `text-${snapshot?.report.mode ?? mode}-report.json`,
    description: snapshotFresh
      ? "已完成实验的实际序列、完整方法、参数与指标快照"
      : "历史实验快照（输入、方法或参数已变化）；JSON 中保留实际计算时的原文与参数",
    getText: getMetricsJson,
    enabled: Boolean(snapshot),
  });
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const invalidateTask = useCallback(() => {
    generation.current++;
    controller.current?.abort();
  }, []);
  const setOption = <K extends keyof TextMetricOptions>(key: K, value: TextMetricOptions[K]) =>
    setOptions((previous) => ({ ...previous, [key]: value }));
  useEffect(() => {
    invalidateTask();
    setReport(null);
    setRunning(false);
    setError("");
    setStatus("");
    setVisible(50);
    return invalidateTask;
  }, [before, after, options, mode, invalidateTask]);
  const run = async () => {
    controller.current?.abort();
    const current = ++generation.current;
    const abort = new AbortController();
    controller.current = abort;
    setRunning(true);
    setError("");
    setStatus("");
    setReport(null);
    try {
      const result = await runTextMetrics({ mode, before, after, options }, abort.signal);
      if (current === generation.current && !abort.signal.aborted) {
        setReport(result);
        setSnapshot({ report: result, computedAt: new Date().toISOString() });
      }
    } catch (cause) {
      if (current === generation.current && !abort.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === generation.current) setRunning(false);
    }
  };
  const cancel = () => {
    generation.current++;
    controller.current?.abort();
    setRunning(false);
    setStatus("计算已取消，后台 Worker 已终止。");
  };
  const exportReport = () => {
    if (!report) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `text-${mode}-report.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const features = useMemo(() => {
    const items = [...(report?.distribution?.features ?? [])];
    if (featureSort === "contribution") items.sort((a, b) => (b.jsContribution ?? 0) - (a.jsContribution ?? 0));
    if (featureSort === "frequency") items.sort((a, b) => b.beforeCount + b.afterCount - a.beforeCount - a.afterCount);
    return items;
  }, [report, featureSort]);
  const distances = report?.distances,
    distribution = report?.distribution;
  const controlClass = "bg-background block h-9 w-full rounded-md border px-2 text-xs";
  return (
    <section className="bg-card mt-4 space-y-5 rounded-xl border p-5" aria-busy={running}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{mode === "distance" ? "序列距离与编辑代价" : "离散分布与词汇覆盖"}</h2>
          <p className="text-muted-foreground mt-1 max-w-3xl text-xs leading-relaxed">
            {mode === "distance"
              ? "计算最少编辑次数、最长公共子序列及短序列匹配分数。所有距离使用下方明确选择的序列单位，归一化分数方便比较不同长度。"
              : "将序列转换成连续 n-gram 计数，比较频次、概率分布和出现过的特征集合。这里的 cosine 衡量词频结构，不是语义相似度。"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void run()} disabled={running}>
            <Play className="size-4" />
            {mode === "distance" ? "计算距离" : "分析分布"}
          </Button>
          {running && (
            <Button size="sm" variant="outline" onClick={cancel}>
              <Square className="size-3.5" />
              取消计算
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={!report || running} onClick={exportReport}>
            <Download className="size-4" />
            导出指标 JSON
          </Button>
        </div>
      </div>
      <div className="responsive-fields">
        <label className="space-y-1.5 text-xs">
          序列单位
          <NativeSelect
            className={controlClass}
            aria-label="指标序列单位"
            value={options.unit}
            onChange={(event) => setOption("unit", event.target.value as TextMetricOptions["unit"])}
          >
            <NativeSelectOption value="codepoint">字符 · Unicode 码点</NativeSelectOption>
            <NativeSelectOption value="grapheme">字符 · 字素簇</NativeSelectOption>
            <NativeSelectOption value="word">词</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="space-y-1.5 text-xs">
          Unicode 规范化
          <NativeSelect
            className={controlClass}
            aria-label="指标 Unicode 规范化"
            value={options.normalization}
            onChange={(event) => setOption("normalization", event.target.value as TextMetricOptions["normalization"])}
          >
            {["none", "NFC", "NFD", "NFKC", "NFKD"].map((form) => (
              <NativeSelectOption key={form} value={form}>
                {form === "none" ? "保持原样" : form}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <label className="space-y-1.5 text-xs">
          空白处理
          <NativeSelect
            className={controlClass}
            aria-label="指标空白处理"
            value={options.whitespace}
            onChange={(event) => setOption("whitespace", event.target.value as TextMetricOptions["whitespace"])}
          >
            <NativeSelectOption value="preserve">保留空白</NativeSelectOption>
            <NativeSelectOption value="collapse">去首尾并折叠为一个空格</NativeSelectOption>
            <NativeSelectOption value="remove">移除所有空白</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="space-y-1.5 text-xs">
          大小写
          <NativeSelect
            className={controlClass}
            aria-label="指标大小写处理"
            value={String(options.lowercase)}
            onChange={(event) => setOption("lowercase", event.target.value === "true")}
          >
            <NativeSelectOption value="false">区分大小写</NativeSelectOption>
            <NativeSelectOption value="true">转小写（非完整 case folding）</NativeSelectOption>
          </NativeSelect>
        </label>
        {options.unit === "word" && (
          <>
            <label className="space-y-1.5 text-xs">
              词切分方法
              <NativeSelect
                className={controlClass}
                aria-label="指标词切分方法"
                value={options.wordTokenizer}
                onChange={(event) =>
                  setOption("wordTokenizer", event.target.value as TextMetricOptions["wordTokenizer"])
                }
              >
                <NativeSelectOption value="intl">Intl.Segmenter · 仅词项</NativeSelectOption>
                <NativeSelectOption value="whitespace">按空白分词 · 保留附着标点</NativeSelectOption>
              </NativeSelect>
            </label>
            {options.wordTokenizer === "intl" && (
              <label className="space-y-1.5 text-xs">
                分词语言
                <NativeSelect
                  className={controlClass}
                  aria-label="指标分词语言"
                  value={options.locale}
                  onChange={(event) => setOption("locale", event.target.value as TextMetricOptions["locale"])}
                >
                  <NativeSelectOption value="zh">中文 zh</NativeSelectOption>
                  <NativeSelectOption value="en">英文 en</NativeSelectOption>
                </NativeSelect>
              </label>
            )}
          </>
        )}
        {mode === "distribution" && (
          <label className="space-y-1.5 text-xs">
            连续 n-gram
            <NativeSelect
              className={controlClass}
              aria-label="分布 n-gram"
              value={options.ngram}
              onChange={(event) => setOption("ngram", Number(event.target.value))}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <NativeSelectOption key={n} value={n}>
                  {n}-gram
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
      </div>
      <div className="bg-muted/35 rounded-lg border px-3 py-2.5 text-xs leading-relaxed">
        <p>处理顺序：Unicode 规范化 → 转小写 → 空白处理 → 切分单位。设置只作用于指标，不修改输入或 Patch。</p>
        {options.unit === "word" && (
          <p className="text-muted-foreground mt-1">
            {options.wordTokenizer === "intl"
              ? "Intl 词模式仅保留 isWordLike 词项，标点和独立空白不进入序列；分词依赖运行时 ICU，报告包含实际单位数组以便复现。"
              : "按空白切分没有中文词法分析，连续中文文本可能只有一个单元；标点附着在词内。"}
          </p>
        )}
        <p className="text-muted-foreground mt-1">
          {mode === "distance"
            ? "后台计算上限：每侧 64 KiB、8,192 个单位，左右单位数乘积 ≤ 4,000,000；算法预算 2.5 秒，Worker 超过 3 秒强制终止。"
            : "每侧 64 KiB、32,768 个单位；n-gram 不添加边界标记或平滑。任一侧没有可用 n-gram 时，联合分布指标显示未定义。"}
        </p>
      </div>
      {running && (
        <p role="status" className="text-muted-foreground text-sm">
          正在后台计算{mode === "distance" ? "序列距离" : "分布特征"}… 修改输入或参数会取消当前任务。
        </p>
      )}
      {status && (
        <p role="status" className="text-muted-foreground text-xs">
          {status}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!report && !running && !error && (
        <p className="text-muted-foreground rounded-lg border border-dashed p-5 text-sm">
          设定单位与预处理后，点击“{mode === "distance" ? "计算距离" : "分析分布"}
          ”。报告记录精确输入、实际序列、完整参数与方法。
        </p>
      )}
      {report && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <h3 className="text-sm font-medium">输入表征 · {unitNames[report.parameters.unit]}</h3>
            <span className="text-muted-foreground font-mono text-xs">{report.elapsedMs.toFixed(1)} ms</span>
          </div>
          <div className="overflow-x-auto">
            <Table unwrapped className="w-full text-left text-xs">
              <TableHeader className="text-muted-foreground">
                <TableRow>
                  <TableHead className="p-2 font-medium">输入</TableHead>
                  <TableHead className="p-2 font-medium">原文码点</TableHead>
                  <TableHead className="p-2 font-medium">序列长度</TableHead>
                  <TableHead className="p-2 font-medium">不同单位数</TableHead>
                  <TableHead className="p-2 font-medium">Type / Token</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(["before", "after"] as const).map((side) => (
                  <TableRow key={side} className="border-t">
                    <TableHead className="p-2 font-medium">{side === "before" ? "文本 A" : "文本 B"}</TableHead>
                    <TableCell className="p-2 font-mono">{report.input[side].sourceCodepoints}</TableCell>
                    <TableCell className="p-2 font-mono">{report.input[side].units.length}</TableCell>
                    <TableCell className="p-2 font-mono">{report.input[side].uniqueUnits}</TableCell>
                    <TableCell className="p-2 font-mono">{metricPercent(report.input[side].typeTokenRatio)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-xs font-medium">检查实际预处理序列</summary>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {(["before", "after"] as const).map((side) => (
                <div key={side} className="min-w-0">
                  <p className="mb-2 text-xs">
                    {side === "before" ? "文本 A" : "文本 B"} · 前 200 个单位 / 全部在报告中
                  </p>
                  <pre
                    aria-label={`文本 ${side === "before" ? "A" : "B"} 指标序列`}
                    className="bg-muted/40 max-h-40 overflow-auto rounded p-2 text-xs break-all whitespace-pre-wrap"
                  >
                    {JSON.stringify(report.input[side].units.slice(0, 200))}
                  </pre>
                </div>
              ))}
            </div>
          </details>
          {distances && (
            <>
              <StaggerList className="responsive-cards">
                {[
                  {
                    label: "Levenshtein",
                    value: String(distances.levenshtein),
                    detail: "单位代价的插入、删除、替换次数；越小越接近。",
                    similarity: distances.levenshteinSimilarity,
                    formula: "相似度 = 1 − d / max(n,m)；范围 [0,1]",
                  },
                  {
                    label: "Damerau–Levenshtein",
                    value: String(distances.damerauLevenshtein),
                    detail: "完整编辑距离，另允许相邻交换；同一子串可多次编辑，不是 OSA。",
                    similarity: distances.damerauSimilarity,
                    formula: "相似度 = 1 − d / max(n,m)；范围 [0,1]",
                  },
                  {
                    label: "LCS / Indel 距离",
                    value: String(distances.lcsIndelDistance),
                    detail: `最长公共子序列长度 ${distances.lcsLength}；只插入/删除的距离 = n+m−2×LCS。`,
                    similarity: distances.lcsSimilarity,
                    formula: "相似度 = 2×LCS / (n+m)；范围 [0,1]",
                  },
                  {
                    label: "Jaro–Winkler",
                    value: metricNumber(distances.jaroWinkler),
                    detail: `短序列匹配相似度；基础 Jaro = ${metricNumber(distances.jaro)}。偏好共同前缀，不表示语义一致。`,
                    similarity: distances.jaroWinkler,
                    formula: "范围 [0,1]；前缀≤4，权重0.1，仅Jaro>0.7时加分",
                  },
                ].map((metric) => (
                  <div key={metric.label} className="space-y-2 rounded-xl border p-4">
                    <h4 className="text-sm font-medium">{metric.label}</h4>
                    <p className="font-mono text-2xl font-semibold">{metric.value}</p>
                    <p className="text-muted-foreground min-h-10 text-xs leading-relaxed">{metric.detail}</p>
                    <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                      <div
                        className="bg-foreground/70 h-full rounded-full"
                        style={{ width: `${metric.similarity * 100}%` }}
                      />
                    </div>
                    <p className="text-xs">归一化相似度 {metricPercent(metric.similarity)}</p>
                    <p className="text-muted-foreground text-[11px]">{metric.formula}</p>
                  </div>
                ))}
              </StaggerList>
              <p className="text-muted-foreground text-xs">
                n、m 为处理后的左右序列长度。空序列与空序列的距离为 0、相似度为
                1。词粒度的单位代价不衡量词义，也不对插入、删除和替换进行任务权重校准。
              </p>
            </>
          )}
          {distribution && (
            <>
              <StaggerList className="responsive-fields">
                {[
                  {
                    label: "Jensen–Shannon divergence",
                    value: distribution.jensenShannonDivergence,
                    detail: "log₂ 概率散度 [0,1]，越小分布越接近；非开方距离。",
                  },
                  {
                    label: "频次向量 cosine",
                    value: distribution.frequencyCosine,
                    detail: "原始 n-gram 计数余弦 [0,1]，越大频次结构越接近。",
                  },
                  {
                    label: "集合 Jaccard",
                    value: distribution.setJaccard,
                    detail: "特征交集 / 并集 [0,1]，只考虑是否出现，不考虑次数。",
                  },
                  {
                    label: "Total variation",
                    value: distribution.totalVariation,
                    detail: "½Σ|P−Q|，范围 [0,1]；越小分布差异越少。",
                  },
                ].map((metric) => (
                  <div key={metric.label} className="space-y-2 rounded-xl border p-4">
                    <h4 className="text-xs font-medium">{metric.label}</h4>
                    <p className="font-mono text-xl font-semibold">{metricNumber(metric.value)}</p>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">{metric.detail}</p>
                  </div>
                ))}
              </StaggerList>
              <div className="responsive-metrics bg-muted/30 rounded-lg border p-4 text-xs">
                <p>
                  n-gram 数量：{distribution.beforeTotal} / {distribution.afterTotal}
                  <br />
                  <span className="text-muted-foreground">
                    不同特征：{distribution.beforeUnique} / {distribution.afterUnique}
                  </span>
                </p>
                <p>
                  共同特征：{distribution.shared} / 并集 {distribution.union}
                  <br />
                  <span className="text-muted-foreground">
                    A 被 B 覆盖 {metricPercent(distribution.beforeCoverage)} · B 被 A 覆盖{" "}
                    {metricPercent(distribution.afterCoverage)}
                  </span>
                </p>
                <p>
                  熵 H(P) / H(Q)：{metricNumber(distribution.beforeEntropy)} / {metricNumber(distribution.afterEntropy)}{" "}
                  bit
                  <br />
                  <span className="text-muted-foreground">
                    JS distance = √divergence：{metricNumber(distribution.jensenShannonDistance)}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-medium">差异特征 · {report.parameters.ngram}-gram</h3>
                <NativeSelect
                  aria-label="分布特征排序"
                  className="bg-background rounded-md border px-2 py-1.5 text-xs"
                  value={featureSort}
                  onChange={(event) => {
                    setFeatureSort(event.target.value as typeof featureSort);
                    setVisible(50);
                  }}
                >
                  <NativeSelectOption value="delta">绝对概率差 |Δp|</NativeSelectOption>
                  <NativeSelectOption value="contribution">JS 散度贡献</NativeSelectOption>
                  <NativeSelectOption value="frequency">两侧总频次</NativeSelectOption>
                </NativeSelect>
              </div>
              <div className="max-h-[60dvh] overflow-auto rounded-lg border">
                <Table unwrapped className="w-full text-left text-xs">
                  <TableHeader className="bg-muted sticky top-0">
                    <TableRow>
                      {["特征单位数组", "A 频次", "B 频次", "P", "Q", "Δp = Q−P", "JS 贡献"].map((label) => (
                        <TableHead key={label} className="p-3 font-medium whitespace-nowrap">
                          {label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {features.slice(0, visible).map((feature) => (
                      <TableRow key={JSON.stringify(feature.feature)} className="border-t">
                        <TableCell className="max-w-72 p-3 font-mono break-all whitespace-pre-wrap">
                          {JSON.stringify(feature.feature)}
                        </TableCell>
                        <TableCell className="p-3 font-mono">{feature.beforeCount}</TableCell>
                        <TableCell className="p-3 font-mono">{feature.afterCount}</TableCell>
                        <TableCell className="p-3 font-mono">{metricNumber(feature.beforeProbability)}</TableCell>
                        <TableCell className="p-3 font-mono">{metricNumber(feature.afterProbability)}</TableCell>
                        <TableCell className="p-3 font-mono">
                          {feature.delta > 0 ? "+" : ""}
                          {metricNumber(feature.delta)}
                        </TableCell>
                        <TableCell className="p-3 font-mono">{metricNumber(feature.jsContribution)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {!features.length && (
                  <p className="text-muted-foreground p-4 text-xs">当前单位数小于 n，无法构造特征。</p>
                )}
              </div>
              {features.length > visible && (
                <Button size="sm" variant="outline" onClick={() => setVisible((value) => value + 50)}>
                  再显示 50 项（已显示 {visible} / {features.length}）
                </Button>
              )}
              <p className="text-muted-foreground text-xs">
                一元分布忽略次序；n&gt;1 只捕获局部次序。相同词袋可得到 cosine=1、JS=0，即使句意相反。完整特征表会写入
                JSON。
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
