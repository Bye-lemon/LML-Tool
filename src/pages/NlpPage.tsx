import { Fragment, useEffect, useRef, useState } from "react";
import { Info, AlertTriangle } from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { useNlpDownload, startNlpDownload } from "@/lib/nlp-download";
import { tokenTextGaps } from "@/lib/nlp-visual";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { TokenizerComparison } from "@/components/nlp/TokenizerComparison";
import { TokenizerCorpusBenchmark } from "@/components/nlp/TokenizerCorpusBenchmark";
import { WorkbenchModeTabs } from "@/components/nlp/DatasetInput";
import { useWorkbenchMode } from "@/lib/nlp-workbench-mode";
import { TOKENIZER_TEXT_EXAMPLES, downloadNlpJson, tokenizerReport } from "@/lib/nlp-tokenizer-report";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { encodeTokens, listTokenizers, getNlpCacheSettings } from "@/lib/tauri-commands";
import type { TokenizerInfo, TokenizerSource, TokenResult } from "@/types/nlp";

const COLORS = [
  "bg-blue-100 text-blue-950 dark:bg-blue-950 dark:text-blue-100",
  "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
  "bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100",
  "bg-rose-100 text-rose-950 dark:bg-rose-950 dark:text-rose-100",
  "bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100",
];
const EXAMPLES = [
  "Qwen/Qwen3-0.6B",
  "google-bert/bert-base-multilingual-cased",
  "openai-community/gpt2",
  "google/mt5-small",
];
const SOURCE_KEY = "lml-nlp-source";
let previousExperimentMode: "single" | "compare" = "single";
let previousSpecialSetting = false;
function initialSource(): TokenizerSource {
  try {
    return localStorage.getItem(SOURCE_KEY) === "hf-mirror" ? "hf-mirror" : "huggingface";
  } catch {
    return "huggingface";
  }
}

export default function NlpPage() {
  const task = useNlpDownload();
  const [model, setModel] = useState(task.model || EXAMPLES[0]);
  const [source, setSource] = useState<TokenizerSource>(() =>
    task.busy ? (task.source ?? initialSource()) : initialSource(),
  );
  const [cached, setCached] = useState<TokenizerInfo[]>([]);
  const [cacheDirectory, setCacheDirectory] = useState("");
  const active = task.info;
  const loading = task.busy;
  const { text, setText } = useNlpWorkspace("/nlp");
  const [special, setSpecial] = useState(previousSpecialSetting);
  useEffect(() => {
    previousSpecialSetting = special;
  }, [special]);
  const [result, setResult] = useState<TokenResult | null>(null);
  const [encoding, setEncoding] = useState(false);
  const [pageError, setError] = useState("");
  const error = task.error || pageError;
  const [encodeError, setEncodeError] = useState("");
  const [view, setView] = useState<"text" | "pieces" | "ids">("text");
  const [selected, setSelected] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [labMode, setLabMode] = useState<"single" | "compare">(previousExperimentMode);
  const [workbenchMode, setWorkbenchMode] = useWorkbenchMode("/nlp");
  useEffect(() => {
    previousExperimentMode = labMode;
  }, [labMode]);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void Promise.all([listTokenizers(), getNlpCacheSettings()])
      .then(([items, settings]) => {
        if (mounted.current) {
          setCached((current) =>
            Array.from(new Map([...items, ...current].map((item) => [item.model, item])).values()).sort((a, b) =>
              a.model.localeCompare(b.model),
            ),
          );
          setCacheDirectory(settings.directory);
        }
      })
      .catch((e) => {
        if (mounted.current) setError(String(e));
      });
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setSelected(null);
    setPage(0);
    setEncodeError("");
    if (!active || workbenchMode === "dataset") {
      setEncoding(false);
      return;
    }
    setEncoding(true);
    const timer = setTimeout(() => {
      void encodeTokens(active.model, text, special)
        .then((value) => {
          if (!cancelled) setResult(value);
        })
        .catch((e) => {
          if (!cancelled) setEncodeError(String(e));
        })
        .finally(() => {
          if (!cancelled) setEncoding(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, text, special, workbenchMode]);

  useEffect(() => {
    if (!active) return;
    setModel(active.model);
    setCached((items) =>
      [...items.filter((item) => item.model !== active.model), active].sort((a, b) => a.model.localeCompare(b.model)),
    );
  }, [active]);
  function load(id = model) {
    setError("");
    void startNlpDownload(id, source);
  }
  const token = selected === null ? null : result?.tokens[selected];
  const count = result?.tokens.length ?? 0;
  const gaps = tokenTextGaps(text, result?.tokens ?? []);
  const visible = result?.tokens.slice(page * 500, (page + 1) * 500) ?? [];

  return (
    <PageShell wide>
      <ToolPageHead
        kicker="NLP TOOLBOX"
        title="分词实验室"
        lead="Tokenizer · 看见文本如何被模型拆分。下载一次，即可在本机离线分析。"
      />
      <WorkbenchModeTabs value={workbenchMode} onChange={setWorkbenchMode} />
      {workbenchMode === "sample" && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="bg-muted/40 inline-flex rounded-lg border p-1" role="group" aria-label="实验模式">
            <Button
              size="sm"
              variant={labMode === "single" ? "secondary" : "ghost"}
              aria-pressed={labMode === "single"}
              onClick={() => setLabMode("single")}
            >
              单模型观察
            </Button>
            <Button
              size="sm"
              variant={labMode === "compare" ? "secondary" : "ghost"}
              aria-pressed={labMode === "compare"}
              onClick={() => setLabMode("compare")}
            >
              多模型对比
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">本地计算 · 同一份文本 · 可导出完整 Token 记录</p>
        </div>
      )}
      <section className="bg-card space-y-4 rounded-xl border p-5" aria-label="Tokenizer 配置">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <div className="min-w-64 flex-1 space-y-2">
            <label htmlFor="nlp-model" className="text-sm font-medium">
              Hugging Face 模型
            </label>
            <Input
              id="nlp-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="user/model 或 https://huggingface.co/user/model"
              disabled={loading}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="nlp-source" className="block text-sm font-medium">
              下载源
            </label>
            <select
              id="nlp-source"
              className="bg-background h-9 rounded-md border px-3 text-sm"
              value={source}
              disabled={loading}
              onChange={(e) => {
                const value = e.target.value as TokenizerSource;
                setSource(value);
                try {
                  localStorage.setItem(SOURCE_KEY, value);
                } catch {
                  /* Preference is optional. */
                }
              }}
            >
              <option value="huggingface">huggingface.co</option>
              <option value="hf-mirror">hf-mirror.com</option>
            </select>
          </div>
          <Button type="submit" disabled={loading || !model.trim()}>
            {loading ? "正在加载…" : "加载 Tokenizer"}
          </Button>
        </form>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">示例模型</span>
          {EXAMPLES.map((id) => (
            <Button key={id} size="sm" variant="outline" disabled={loading} onClick={() => setModel(id)}>
              {id}
            </Button>
          ))}
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          自动读取仓库清单与配置，识别 tokenizer.json、SentencePiece 和独立词表，按配置加载并转换为可视化格式。
          仅下载分词器文件，不下载模型权重。首次转换通过 uv 准备隔离的 Python 运行时；不执行仓库自定义代码。
        </p>
        {error && (
          <Alert variant={error.includes("桌面应用") ? "default" : "destructive"}>
            <Info className="size-4" />
            <AlertTitle>{error.includes("桌面应用") ? "需要桌面应用" : "Tokenizer 加载失败"}</AlertTitle>
            <AlertDescription>{error.replace(/^Error: /, "")}</AlertDescription>
          </Alert>
        )}
        {loading && task.progress && (
          <div className="space-y-2 rounded-lg border p-3" role="status">
            <p className="text-sm">
              {
                {
                  waiting: "等待任务",
                  connecting: "正在连接下载源",
                  inspecting: "正在分析仓库",
                  converting: "正在加载并转换分词器",
                  downloading: "正在下载",
                  validating: "正在校验 Tokenizer",
                  saving: "正在写入缓存",
                  complete: "已完成",
                  failed: "下载失败",
                }[task.progress.phase]
              }{" "}
              · {task.model}
            </p>
            {task.progress.detail && <p className="text-muted-foreground text-xs break-all">{task.progress.detail}</p>}
            <progress
              className="h-2 w-full"
              aria-label="Tokenizer 下载进度"
              max={task.progress.total || undefined}
              value={task.progress.total ? task.progress.downloaded : undefined}
            />
            <p className="text-muted-foreground text-xs">
              {(task.progress.downloaded / 1048576).toFixed(2)} MiB
              {task.progress.total ? (
                <>
                  {" "}
                  / {(task.progress.total / 1048576).toFixed(2)} MiB ·{" "}
                  {Math.min(100, Math.floor((task.progress.downloaded / task.progress.total) * 100))}%
                </>
              ) : (
                " · 总大小待确认"
              )}{" "}
              · 切换页面后继续在后台下载，请保持应用运行。
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <label htmlFor="nlp-cache" className="text-sm">
            本地缓存（{cached.length}）
          </label>
          <select
            id="nlp-cache"
            className="bg-background h-9 max-w-full rounded-md border px-3 text-sm"
            disabled={loading || !cached.length}
            value={active?.model ?? ""}
            onChange={(e) => {
              if (e.target.value) void load(e.target.value);
            }}
          >
            <option value="">选择已缓存的 Tokenizer</option>
            {cached.map((item) => (
              <option key={item.model} value={item.model}>
                {item.model} · {item.algorithm} · {(item.bytes / 1048576).toFixed(1)} MiB
              </option>
            ))}
          </select>
          <span className="text-muted-foreground text-xs break-all">
            {cacheDirectory || "缓存目录在桌面应用中读取"} · 两个下载源共用缓存
          </span>
          <a href="#/settings/nlp-cache" className="text-sm underline underline-offset-4">
            缓存设置
          </a>
          <a href="#/settings/network-proxy" className="text-sm underline underline-offset-4">
            网络代理设置
          </a>
        </div>
        {active?.repository && (
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer">
              仓库分析 · {active.repository.tokenizer_class} · {active.algorithm}
            </summary>
            <p className="text-muted-foreground mt-2 break-all">版本：{active.repository.revision}</p>
            <p className="text-muted-foreground mt-2">使用的文件：{active.repository.files.join("、")}</p>
          </details>
        )}
      </section>

      {workbenchMode === "sample" && (
        <div className={`mt-5 grid gap-5 ${labMode === "single" ? "xl:grid-cols-2" : ""}`}>
          <section className="bg-card space-y-4 rounded-xl border p-5">
            <div className="flex items-center justify-between">
              <label htmlFor="nlp-text" className="font-medium">
                输入文本
              </label>
              <Button variant="ghost" size="sm" onClick={() => setText("")}>
                清空文本
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">试一段</span>
              {TOKENIZER_TEXT_EXAMPLES.map((example) => (
                <Button key={example.label} variant="outline" size="sm" onClick={() => setText(example.text)}>
                  {example.label}
                </Button>
              ))}
            </div>
            <Textarea
              id="nlp-text"
              className="min-h-72 resize-y font-mono text-sm leading-7"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="输入要分析的文本…"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">
                {Array.from(text).length.toLocaleString()} 字符 ·{" "}
                {new TextEncoder().encode(text).length.toLocaleString()} 字节 / 64 KiB
              </span>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={special} onChange={(e) => setSpecial(e.target.checked)} />
                添加特殊 Token
              </label>
            </div>
            <p className="text-muted-foreground text-xs">
              文本只在本机处理。特殊 Token 遵循文件内的后处理配置；此处不应用聊天模板。
            </p>
          </section>
          {labMode === "single" && (
            <section className="bg-card space-y-4 rounded-xl border p-5" aria-label="分词结果">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-medium">{result ? `${count.toLocaleString()} Tokens` : "分词可视化"}</h2>
                <div className="flex gap-1" role="group" aria-label="显示方式">
                  {(
                    [
                      ["text", "文本"],
                      ["pieces", "词片段"],
                      ["ids", "Token IDs"],
                    ] as const
                  ).map(([key, label]) => (
                    <Button
                      key={key}
                      size="sm"
                      variant={view === key ? "secondary" : "ghost"}
                      aria-pressed={view === key}
                      onClick={() => setView(key)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
              {active && (
                <p className="text-muted-foreground text-xs">
                  {active.model} · {active.algorithm} · 词表 {active.vocab_size.toLocaleString()}
                </p>
              )}
              {result && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                  <span className="text-muted-foreground text-xs">
                    字符 / Token{" "}
                    <strong className="text-foreground ml-1 font-mono text-base">
                      {count ? (Array.from(text).length / count).toFixed(2) : "—"}
                    </strong>{" "}
                    · 特殊 Token {result.tokens.filter((piece) => piece.special).length}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      downloadNlpJson(
                        "tokenizer-result.json",
                        tokenizerReport(text, special, [{ model: active!.model, result }], cached),
                      )
                    }
                  >
                    导出结果 JSON
                  </Button>
                </div>
              )}
              {encodeError && (
                <Alert variant="destructive">
                  <AlertTriangle className="size-4" />
                  <AlertTitle>分词失败</AlertTitle>
                  <AlertDescription>{encodeError.replace(/^Error: /, "")}</AlertDescription>
                </Alert>
              )}
              <div
                className="bg-muted/20 min-h-48 rounded-lg border p-3 font-mono text-sm leading-8 break-all whitespace-pre-wrap"
                aria-busy={encoding}
              >
                {!active ? (
                  <span className="text-muted-foreground">加载 Tokenizer 后，在这里查看分词结果。</span>
                ) : encoding ? (
                  <span role="status">正在分词…</span>
                ) : result && count === 0 ? (
                  <span className="text-muted-foreground">没有 Token，请输入文本。</span>
                ) : (
                  visible.map((piece, i) => {
                    const index = page * 500 + i;
                    const label =
                      view === "ids"
                        ? String(piece.id)
                        : view === "pieces"
                          ? piece.token
                          : piece.special
                            ? piece.token
                            : text.slice(piece.start, piece.end) || piece.token;
                    return (
                      <Fragment key={index}>
                        {view === "text" && gaps.before[index]}
                        <button
                          key={index}
                          type="button"
                          aria-label={`Token ${index}: ${piece.id}`}
                          aria-pressed={selected === index}
                          onClick={() => setSelected(index)}
                          title={`#${index} · ID ${piece.id} · ${piece.token} · [${piece.start}, ${piece.end})`}
                          className={`${COLORS[index % COLORS.length]} mx-px cursor-pointer rounded px-1 py-1 ${selected === index ? "ring-foreground ring-2" : ""}`}
                        >
                          {label}
                        </button>
                      </Fragment>
                    );
                  })
                )}
                {view === "text" && result && !encoding && (page + 1) * 500 >= count && gaps.after}
              </div>
              {count > 500 && (
                <div className="flex items-center justify-between text-xs">
                  <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                    上一页
                  </Button>
                  <span>
                    {page + 1} / {Math.ceil(count / 500)} · 每页 500 Tokens
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={(page + 1) * 500 >= count}
                    onClick={() => setPage(page + 1)}
                  >
                    下一页
                  </Button>
                </div>
              )}
              <p className="text-muted-foreground text-xs">
                点击色块查看详情。字节级分词可能使多个 Token 对应同一汉字或
                emoji；文本视图会重复显示对应字符，以保留每个 Token 的边界。
              </p>
              {token && (
                <dl className="bg-muted/30 grid grid-cols-2 gap-3 rounded-lg p-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Token ID</dt>
                    <dd>{token.id}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">位置（UTF-16）</dt>
                    <dd>
                      [{token.start}, {token.end})
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">原始词片段{token.special ? " · 特殊 Token" : ""}</dt>
                    <dd className="font-mono break-all whitespace-pre-wrap">{JSON.stringify(token.token)}</dd>
                  </div>
                </dl>
              )}
              {result && (
                <details className="text-sm">
                  <summary className="cursor-pointer">查看完整解码文本</summary>
                  <pre className="bg-muted/30 mt-2 max-h-48 overflow-auto rounded p-3 whitespace-pre-wrap">
                    {result.decoded}
                  </pre>
                </details>
              )}
            </section>
          )}
        </div>
      )}
      {workbenchMode === "sample" && (
        <div className="mt-4">
          <TextTransfer text={text} source="分词实验室" />
        </div>
      )}
      {workbenchMode === "sample" && labMode === "compare" && (
        <TokenizerComparison text={text} cached={cached} special={special} />
      )}
      {workbenchMode === "dataset" && (
        <>
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={special} onChange={(e) => setSpecial(e.target.checked)} />
            添加特殊 Token（应用到新评估任务）
          </label>
          <TokenizerCorpusBenchmark cached={cached} special={special} />
        </>
      )}
    </PageShell>
  );
}
