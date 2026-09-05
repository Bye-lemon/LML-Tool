import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, Info, FlaskConical } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import {
  chunkCharacters,
  chunkStructured,
  summarizeChunks,
  CHUNK_PRESETS,
  chunkTokens,
  chunkOverlapSegments,
  chunksToJsonl,
  validateChunkOptions,
  type ChunkMode,
  type TextChunk,
} from "@/lib/nlp-chunking";
import { encodeTokens, listTokenizers } from "@/lib/tauri-commands";
import type { TokenizerInfo } from "@/types/nlp";

const PAGE_SIZE = 50;
export default function ChunkingPage() {
  const { text, setText } = useNlpWorkspace();
  const [mode, setMode] = useState<ChunkMode>("characters");
  const [size, setSize] = useState(256);
  const [overlap, setOverlap] = useState(32);
  const [models, setModels] = useState<TokenizerInfo[]>([]);
  const [model, setModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [chunks, setChunks] = useState<TextChunk[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(0);
  const [page, setPage] = useState(0);
  const [measureTokens, setMeasureTokens] = useState(false);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [countError, setCountError] = useState("");
  const [countBusy, setCountBusy] = useState(false);
  const [contextOnly, setContextOnly] = useState(true);

  useEffect(() => {
    if (mode !== "tokens" && !measureTokens) return;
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
  }, [mode, measureTokens]);

  useEffect(() => {
    let current = true;
    setChunks([]);
    setSelected(0);
    setPage(0);
    setError("");
    setBusy(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          validateChunkOptions(size, overlap);
          if (new TextEncoder().encode(text).length > 65536) throw new Error("单次切块上限为 64 KiB，请缩小输入文本。");
          if (mode === "tokens" && !model) {
            if (current) setBusy(false);
            return;
          }
          const result =
            mode === "tokens"
              ? chunkTokens(text, (await encodeTokens(model, text, false)).tokens, size, overlap)
              : mode === "paragraphs" || mode === "recursive"
                ? chunkStructured(text, size, overlap, mode)
                : chunkCharacters(text, size, overlap, mode === "sentences");
          if (current) setChunks(result);
        } catch (cause) {
          if (current) setError(String(cause));
        } finally {
          if (current) setBusy(false);
        }
      })();
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, mode, model, size, overlap]);

  useEffect(() => {
    let current = true;
    setCounts({});
    setCountError("");
    setCountBusy(false);
    if (!measureTokens || !model || !chunks.length) return;
    setCountBusy(true);
    const visible = chunks.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    let next = 0;
    const worker = async () => {
      while (current && next < visible.length) {
        const item = visible[next++];
        try {
          const result = await encodeTokens(model, item.text, false);
          if (current) setCounts((values) => ({ ...values, [item.index]: result.tokens.length }));
        } catch (cause) {
          if (current) setCountError(String(cause));
          return;
        }
      }
    };
    void Promise.all([worker(), worker()]).finally(() => {
      if (current) setCountBusy(false);
    });
    return () => {
      current = false;
    };
  }, [chunks, model, measureTokens, page]);

  const active = chunks[selected];
  const summary = useMemo(() => summarizeChunks(chunks), [chunks]);
  const activeSegments = useMemo(() => chunkOverlapSegments(chunks, selected), [chunks, selected]);
  const pages = Math.max(1, Math.ceil(chunks.length / PAGE_SIZE));
  const exportJsonl = () => {
    const data = chunksToJsonl(
      chunks.map((item) => ({
        ...item,
        ...(counts[item.index] !== undefined ? { standalone_tokens: counts[item.index] } : {}),
      })),
      {
        mode,
        size,
        overlap,
        ...(mode === "tokens" ? { model } : {}),
        ...(measureTokens && model ? { measured_model: model } : {}),
      },
    );
    const url = URL.createObjectURL(new Blob([data], { type: "application/x-ndjson;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "text-chunks.jsonl";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <PageShell>
      <ToolPageHead
        kicker="NLP TOOLBOX"
        title="文本切块实验室"
        lead="从段落结构到 Token 预算，比较边界、长度与重复开销。选择一个块，继续检查或导出带原文位置的 JSONL。"
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setText(
                '# 文档检索与切块实验\n\n这是一份用于比较切块策略的示例文档，包含标题、段落、编号、代码、中英文和 emoji。请先载入示例，再依次选择“短段阅读”“文档检索”和“段落整理”，观察块的数量、最长长度以及重叠区域。所有内容均为本地实验材料，不对应真实业务数据。\n\n## 1. 为什么要切块\n\n检索系统通常先把长文档拆成较小的文本块，再为每个块建立索引。用户提出问题时，系统寻找相关文本，将检索结果组合成上下文。块太短时，概念的定义可能留在上一块，结论却出现在下一块；块太长时，无关信息会占用输入预算，也让结果难以快速检查。\n\n设想一份产品手册：第一段介绍设备的使用环境，第二段说明启动步骤，第三段列出故障排查方法。如果只按固定位置截断，条件和步骤可能被分开。保留段落、句子与列表附近的边界，可以让单块更容易理解；最终效果仍需要用真实查询验证。\n\n## 2. 三种字符策略\n\n1. 固定字符窗口：按 Unicode 码点计数，达到设定大小就切分，适合观察稳定的长度上限。\n2. 句段优先：优先利用标点和换行，长句没有合适边界时继续按预算拆分。\n3. 递归分隔：先尝试段落，再逐级使用换行、中英文句末标点、空白和码点，最后合并可以放在一起的片段。\n\n这些策略处理的是文本结构。标题与内容之间的关系、两个段落是否讨论同一个主题、表格是否需要完整保留，都无法只靠字符数量保证。实验时可以先查看结果，再把有疑问的块发送到 Unicode 检查或分词实验室，观察具体边界。\n\n## 3. 重叠的收益与代价\n\n相邻块保留少量相同文本，可以减少跨边界信息丢失。例如，一个术语在上一段定义，下一段继续使用这个术语，适量重叠有助于保留解释。重叠量越大，文本在输出中出现的次数也可能越多；存储、分词和后续处理都需要承担额外开销。\n\n请尝试把文档检索预设的重叠量从 120 改为 0，再改为 200。观察“重复占比”如何变化，以及紫色区域是否覆盖了整个短句。这里的重复占比是重复输出的字符数量除以全部输出字符数量，不能直接代表检索质量。\n\n## 4. 配置与代码示例\n\n以下 JavaScript 片段展示实验参数。它用于观察代码缩进、空行和标点对边界的影响，不会在页面中执行。\n\n```javascript\nconst options = {\n  strategy: "recursive",\n  chunkSize: 800,\n  chunkOverlap: 120,\n  keepSeparators: true,\n};\n\nconst report = {\n  source: "local-example.md",\n  language: ["zh", "en"],\n  tags: ["retrieval", "chunking"],\n};\nconsole.log(options, report);\n```\n\n## 5. English passage\n\nA useful chunk should contain enough context to be understood on its own. Shorter chunks can make individual facts easier to locate, while longer chunks may preserve explanations and examples. Neither choice is always better. Compare several settings using representative documents and questions, then inspect both the retrieved content and the source locations.\n\n## 6. 多语言与可见边界\n\n中文使用句号。英文常用句号. 列表也可能出现分号；路径、版本号与小数中的点不一定表示句子结束。例如 v2.4.1、3.14159 和 C:/docs/example.txt 都值得单独检查。全角标点、半角空格以及连续换行也会影响规则切分结果。\n\nemoji 示例：👋、🚀、👨‍👩‍👧‍👦、👍🏽。一个看起来完整的符号可能由多个 Unicode 码点组成。字符模式不会拆开 UTF-16 代理对，但不保证保留所有字素簇；需要查看具体字符结构时，可以把该块发送到 Unicode 检查。\n\n## 7. 实验记录\n\n记录所选策略、块大小、重叠量以及实际使用的 Tokenizer。比较字符长度与 Token 数时，应明确两者单位不同。启用逐块重新分词后，同一模型对单个块得到的 Token 数，可能与它在整段原文中的窗口计数不同。\n\n导出 JSONL 后，每行对应一个文本块，并保留原文索引、策略和参数。可以使用同一份文档重复实验，将异常边界单独保存；也可以把选中的块发送到分词实验室，继续比较不同模型处理中文、英文和代码时的差异。\n',
              );
              setMode("recursive");
              setSize(100);
              setOverlap(15);
            }}
          >
            <FlaskConical className="size-4" />
            载入文档示例
          </Button>
        }
      />
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <div className="space-y-3 border-b pb-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">切块策略</h2>
            <span className="text-muted-foreground text-xs">预设是实验起点，可继续调整</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {CHUNK_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                size="sm"
                variant={
                  mode === preset.mode && size === preset.size && overlap === preset.overlap ? "secondary" : "outline"
                }
                title={preset.detail}
                onClick={() => {
                  setMode(preset.mode);
                  setSize(preset.size);
                  setOverlap(preset.overlap);
                }}
              >
                {preset.label}
                <span className="text-muted-foreground ml-1 font-mono text-[10px]">
                  {preset.size}/{preset.overlap}
                </span>
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <label className="space-y-1 text-sm">
            切块方式
            <select
              aria-label="切块方式"
              className="bg-background block h-10 rounded-md border px-3"
              value={mode}
              onChange={(event) => setMode(event.target.value as ChunkMode)}
            >
              <option value="characters">按字符</option>
              <option value="sentences">句段优先</option>
              <option value="paragraphs">段落优先</option>
              <option value="recursive">递归分隔</option>
              <option value="tokens">按 Token</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            块大小（{mode === "tokens" ? "Token" : "字符"}）
            <Input
              aria-label="块大小"
              className="w-32"
              type="number"
              min={1}
              max={65536}
              step={1}
              value={Number.isNaN(size) ? "" : size}
              onChange={(event) => setSize(event.target.valueAsNumber)}
            />
          </label>
          <label htmlFor="chunk-overlap" className="space-y-1 text-sm">
            重叠量
            <Input
              id="chunk-overlap"
              aria-label="重叠量"
              className="w-32"
              type="number"
              min={0}
              max={Math.max(0, size - 1)}
              step={1}
              value={Number.isNaN(overlap) ? "" : overlap}
              onChange={(event) => setOverlap(event.target.valueAsNumber)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={measureTokens}
              onChange={(event) => setMeasureTokens(event.target.checked)}
            />
            逐块重新分词统计
          </label>
          {(mode === "tokens" || measureTokens) && (
            <label className="space-y-1 text-sm">
              本地 Tokenizer
              <select
                aria-label="切块 Tokenizer"
                className="bg-background block h-10 max-w-full rounded-md border px-3"
                value={model}
                onChange={(event) => setModel(event.target.value)}
              >
                {!models.length && <option value="">请先在分词实验室缓存模型</option>}
                {models.map((item) => (
                  <option key={item.model} value={item.model}>
                    {item.model}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          字符按 Unicode 码点计数，不拆开 UTF-16
          代理对。句段优先使用标点和换行边界，长句按上限拆分。重叠量必须小于块大小。
        </p>
        {(mode === "recursive" || mode === "paragraphs") && (
          <div className="bg-muted/35 rounded-lg border px-3 py-2.5 text-xs leading-relaxed">
            <span className="font-medium">
              {mode === "recursive" ? "段落 → 换行 → 中英文句末标点 → 空白 → 码点" : "优先在空行分隔的段落末尾结束"}
            </span>
            <p className="text-muted-foreground mt-1">
              {mode === "recursive" ? "超过预算的段落逐级细分，再合并相邻片段。" : "没有合适段落边界时按字符上限拆分。"}
              保留分隔符和全部原文，重叠按码点计算；这是基于规则的结构切分，不使用语义模型。
            </p>
          </div>
        )}
        {mode === "tokens" && (
          <Alert>
            <Info className="size-4" />
            <AlertTitle>Token 数是原文分词窗口的计数</AlertTitle>
            <AlertDescription>
              不添加特殊 Token。完整保留同一字符对应的多个
              Token，因此可能超过目标大小；为保证向前推进，重叠量可能缩小。各块单独重新分词时，边界上下文变化可能改变
              Token 数，这不是模型输入预算的严格保证。
            </AlertDescription>
          </Alert>
        )}
        {(mode === "tokens" || measureTokens) && modelError && (
          <Alert>
            <Info className="size-4" />
            <AlertDescription>{modelError}</AlertDescription>
          </Alert>
        )}
        {measureTokens && (
          <p className="text-muted-foreground text-xs">
            使用所选模型对当前页每个块单独重新分词，不添加特殊 Token；切换页自动统计。它反映单块实际 Token 数，与按
            Token 切块的原文窗口计数分开显示。统计不改变块边界。
          </p>
        )}
        {countError && (
          <Alert variant="destructive">
            <AlertDescription>逐块 Token 统计失败：{countError}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertTitle>无法切块</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <label htmlFor="chunk-input" className="block space-y-2 text-sm">
          输入文本
          <Textarea
            id="chunk-input"
            aria-label="切块输入文本"
            className="min-h-48 font-mono"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-muted-foreground text-xs">
            {Array.from(text).length.toLocaleString()} 字符 · {new TextEncoder().encode(text).length.toLocaleString()}{" "}
            字节 / 64 KiB
          </span>
          <TextTransfer text={text} source="切块原文" />
        </div>
        {countBusy && (
          <p role="status" className="text-muted-foreground text-xs">
            正在统计当前页各块 Token 数…
          </p>
        )}
      </section>
      <section className="mt-5 space-y-4" aria-busy={busy}>
        <StaggerList className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "切块数量", value: summary.count.toLocaleString(), detail: "保留源文本位置" },
            { label: "平均长度", value: summary.average.toFixed(1), detail: "字符 / 块" },
            { label: "最长 / 最短", value: `${summary.maximum} / ${summary.minimum}`, detail: "Unicode 码点" },
            {
              label: "重复占比",
              value: `${(summary.repetitionRatio * 100).toFixed(1)}%`,
              detail: `${summary.repeatedCharacters.toLocaleString()} 重复字符 / ${summary.totalCharacters.toLocaleString()} 总输出字符`,
            },
          ].map((metric) => (
            <div key={metric.label} className="bg-card space-y-1.5 rounded-xl border p-4">
              <p className="text-muted-foreground text-xs">{metric.label}</p>
              <p className="font-mono text-xl font-semibold tracking-tight">{busy ? "—" : metric.value}</p>
              <p className="text-muted-foreground text-[11px]">{metric.detail}</p>
            </div>
          ))}
        </StaggerList>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold" aria-live="polite">
            {busy ? "正在切块…" : `切块结果（${chunks.length}）`}
          </h2>
          <Button variant="outline" disabled={busy || !chunks.length} onClick={exportJsonl}>
            <Download className="size-4" />
            导出 JSONL
          </Button>
        </div>
        {chunks.length > 0 && (
          <p className="text-muted-foreground text-xs">
            JSONL 包含策略、大小、重叠量、原文索引和码点单位；启用逐块统计时，当前页已完成的结果附带 standalone_tokens
            和模型名。
          </p>
        )}
        {!busy && !error && !chunks.length && (
          <p className="text-muted-foreground text-sm">
            {mode === "tokens" && !model ? "请先选择已缓存的 Tokenizer。" : "输入文本后查看切块结果。"}
          </p>
        )}
        {active && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="bg-card space-y-3 rounded-xl border p-4">
              <h3 className="text-sm font-medium">选择块查看原文位置</h3>
              <div className="bg-muted/40 flex h-9 gap-0.5 rounded-md border p-1" aria-label="当前页切块长度概览">
                {chunks.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((item) => (
                  <button
                    key={item.index}
                    className={`press-feedback min-w-0 rounded-sm ${selected === item.index ? "bg-foreground" : "bg-muted-foreground/30 hover:bg-muted-foreground/60"}`}
                    style={{ flexGrow: item.characters, flexBasis: 0 }}
                    aria-label={`定位块 ${item.index + 1}`}
                    title={`块 ${item.index + 1} · ${item.characters} 字符`}
                    onClick={() => setSelected(item.index)}
                  />
                ))}
              </div>
              <div className="max-h-96 space-y-2 overflow-auto">
                {chunks.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((item) => (
                  <button
                    key={item.index}
                    type="button"
                    aria-pressed={item.index === selected}
                    className={`interactive-card block w-full rounded-lg border p-3 text-left ${item.index === selected ? "border-primary bg-muted" : "bg-background"}`}
                    onClick={() => setSelected(item.index)}
                  >
                    <span className="block text-xs font-medium">
                      块 {item.index + 1} · {item.characters} 字符
                      {item.tokens !== undefined ? ` · ${item.tokens} 原文 Token` : ""} · [{item.start}, {item.end})
                      {counts[item.index] !== undefined ? ` · ${counts[item.index]} 单块 Token` : ""}
                    </span>
                    <span className="text-muted-foreground mt-2 block truncate font-mono text-xs">
                      {item.text.slice(0, 180)}
                    </span>
                  </button>
                ))}
              </div>
              {pages > 1 && (
                <div className="flex items-center justify-between">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page === 0}
                    onClick={() => {
                      setPage(page - 1);
                      setSelected((page - 1) * PAGE_SIZE);
                    }}
                  >
                    上一页
                  </Button>
                  <span className="text-xs">
                    {page + 1} / {pages}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page + 1 >= pages}
                    onClick={() => {
                      setPage(page + 1);
                      setSelected((page + 1) * PAGE_SIZE);
                    }}
                  >
                    下一页
                  </Button>
                </div>
              )}
            </div>
            <div className="bg-card min-w-0 space-y-3 rounded-xl border p-4">
              <h3 className="text-sm font-medium">块 {active.index + 1} · 原文高亮</h3>
              <label className="text-muted-foreground flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={contextOnly}
                  onChange={(event) => setContextOnly(event.target.checked)}
                />
                只看当前块及前后 80 个字符
              </label>
              <p className="text-muted-foreground text-xs">
                位置使用 UTF-16 索引，左闭右开。黄色为当前块独有区域，紫色为与相邻块的重复区域；悬停查看边界和重叠方向。
              </p>
              <p className="text-xs">
                与前块重叠{" "}
                {
                  Array.from(
                    activeSegments
                      .filter((part) => part.previous)
                      .map((part) => part.text)
                      .join(""),
                  ).length
                }{" "}
                字符 · 与后块重叠{" "}
                {
                  Array.from(
                    activeSegments
                      .filter((part) => part.next)
                      .map((part) => part.text)
                      .join(""),
                  ).length
                }{" "}
                字符{counts[active.index] !== undefined ? ` · ${counts[active.index]} 单块 Token` : ""}
              </p>
              <pre className="bg-background max-h-60 overflow-auto rounded-lg border p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
                {contextOnly
                  ? Array.from(text.slice(0, active.start)).slice(-80).join("")
                  : text.slice(0, active.start)}
                {activeSegments.map((part) => (
                  <mark
                    key={part.start}
                    className={
                      part.previous || part.next ? "bg-violet-200 text-violet-950" : "bg-amber-200 text-amber-950"
                    }
                    title={`[${part.start}, ${part.end}) · ${part.previous && part.next ? "与前后块均重叠" : part.previous ? "与前块重叠" : part.next ? "与后块重叠" : "当前块独有"}`}
                  >
                    {part.text}
                  </mark>
                ))}
                {contextOnly ? Array.from(text.slice(active.end)).slice(0, 80).join("") : text.slice(active.end)}
              </pre>
              <details>
                <summary className="cursor-pointer text-sm">查看当前块完整文本</summary>
                <pre className="max-h-48 overflow-auto py-3 font-mono text-xs break-all whitespace-pre-wrap">
                  {active.text}
                </pre>
              </details>
              <TextTransfer text={active.text} source="文本切块" />
            </div>
          </div>
        )}
      </section>
    </PageShell>
  );
}
