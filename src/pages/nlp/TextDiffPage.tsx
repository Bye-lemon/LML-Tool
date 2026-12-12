import { scheduleDebounced } from "@/lib/pacing";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { EmbeddingComparison } from "@/components/nlp/EmbeddingComparison";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import { SingleGenerationEvaluation } from "@/components/nlp/SingleGenerationEvaluation";
import { TextMetricsPanel } from "@/components/nlp/TextMetricsPanel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { downloadBlob } from "@/lib/browser-download";
import { compareText, compareTokens, type DiffGranularity, type DiffPart } from "@/lib/nlp-diff";
import { createTextPatch, diffChangeGroups, visibleDiffWhitespace } from "@/lib/nlp-diff-presentation";
import { useNlpResource } from "@/lib/nlp-resources";
import { type MetricMode } from "@/lib/nlp-text-metrics";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { encodeTokens, listTokenizers } from "@/lib/tauri-commands";
import type { TokenizerInfo } from "@/types/nlp";
import { ArrowDown, ArrowUp, Copy, Download } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";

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
  const tokenKey = JSON.stringify([text, after, granularity, model, special, tab]);
  const [previousTokenKey, setPreviousTokenKey] = useState(tokenKey);
  if (previousTokenKey !== tokenKey) {
    setPreviousTokenKey(tokenKey);
    setTokenResult({ parts: [], error: "" });
    setBusy(tab === "alignment" && granularity === "token" && Boolean(model));
  }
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
    if (!model) return;
    const cancelScheduled = scheduleDebounced(() => {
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
      cancelScheduled();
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
        if (!(await downloadBlob(new Blob([patch], { type: "text/x-diff;charset=utf-8" }), "text-comparison.patch"))) {
          setNotice("未保存 Patch：保存已取消或写入失败。");
          return;
        }
        setNotice("已导出原始文本的 Unified Patch。");
      } else {
        await navigator.clipboard.writeText(patch);
        setNotice("已复制原始文本的 Unified Patch。");
      }
    } catch (cause) {
      setPatchError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const diffKey = JSON.stringify([text, after, granularity, ignoreCase, ignoreWhitespace, model, special]);
  const [previousDiffKey, setPreviousDiffKey] = useState(diffKey);
  if (previousDiffKey !== diffKey) {
    setPreviousDiffKey(diffKey);
    setChangeIndex(-1);
    setNotice("");
    setPatchError("");
  }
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
          className="grid gap-4 group-data-[layout=horizontal]/workbench:max-h-[calc(100dvh-9rem)] group-data-[layout=horizontal]/workbench:overflow-y-auto group-data-[layout=horizontal]/workbench:pr-1"
          itemClassName="min-w-0"
        >
          <Card
            as="section"
            data-focus-region="文本 A"
            aria-label="文本 A 输入区"
            tabIndex={-1}
            className="space-y-3 p-3 group-data-[layout=horizontal]/workbench:p-5"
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
                className="h-[clamp(5rem,12dvh,8rem)] min-h-20 resize-none font-mono group-data-[layout=horizontal]/workbench:h-[clamp(8rem,30dvh,36rem)]"
              />
            </Field>
          </Card>
          <Card
            as="section"
            data-focus-region="文本 B"
            aria-label="文本 B 输入区"
            tabIndex={-1}
            className="space-y-3 p-3 group-data-[layout=horizontal]/workbench:p-5"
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
                className="h-[clamp(5rem,12dvh,8rem)] min-h-20 resize-none font-mono group-data-[layout=horizontal]/workbench:h-[clamp(8rem,30dvh,36rem)]"
              />
            </Field>
          </Card>
        </StaggerList>
        <Tabs
          value={tab}
          onValueChange={(next) => setTab(next as typeof tab)}
          data-focus-region="对比操作"
          tabIndex={-1}
          className="min-w-0 group-data-[layout=horizontal]/workbench:max-h-[calc(100dvh-9rem)] group-data-[layout=horizontal]/workbench:overflow-y-auto group-data-[layout=horizontal]/workbench:pr-1"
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
              tooltip="导出 Patch（Ctrl+S）"
              onClick={() => void exportPatch(true)}
            >
              <Download className="size-4" />
              导出 Patch
            </Button>
          </div>

          <TabsList
            className="fluent-toolbar sticky top-0 z-10 flex flex-wrap gap-1 rounded-xl border p-1.5"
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
            <TabsContent value="embedding" className="mt-4">
              <EmbeddingComparison left={text} right={after} />
            </TabsContent>
          )}
          {tab === "alignment" && (
            <TabsContent value="alignment" className="mt-4">
              <Card className="space-y-4 p-4">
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
                        {!models.length && (
                          <NativeSelectOption value="">请先在资产中心的模型仓库缓存模型</NativeSelectOption>
                        )}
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
                      按同一词表中的 ID 比较；字节编码标记不作为原文拼接。此模式禁用忽略空白/大小写，避免改变分词边界。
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
                  Patch 始终按原始文本生成，包含被忽略的空白和大小写差异。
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
                        <div
                          className="bg-muted/50 inline-flex rounded-lg border p-1"
                          role="group"
                          aria-label="差异视图"
                        >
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
                          <div className="fluent-toolbar sticky top-0 z-10 grid grid-cols-2 border-b font-sans text-xs font-medium">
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
                      {alignmentReady && !changes.length && (
                        <p className="text-muted-foreground border-t px-4 py-3 font-sans text-xs">
                          当前比较设置下没有差异。
                        </p>
                      )}
                    </div>
                  </>
                )}
              </Card>
            </TabsContent>
          )}
        </Tabs>
      </WorkbenchSplit>
    </PageShell>
  );
}
