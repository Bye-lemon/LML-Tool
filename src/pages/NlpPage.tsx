import { scheduleDebounced } from "@/lib/pacing";
import { TokenizerPicker } from "@/components/nlp/TokenizerPicker";
import { Checkbox } from "@/components/ui/checkbox";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import { LabModeTabs } from "@/components/layout/LabModeTabs";
import { useNlpDownload } from "@/lib/nlp-download";

import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle } from "@/components/ui/fluent-icons";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";

import { tokenTextGaps } from "@/lib/nlp-visual";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { TokenizerComparison } from "@/components/nlp/TokenizerComparison";
import { downloadNlpJson, tokenizerReport } from "@/lib/nlp-tokenizer-report";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { MissingArt } from "@/components/layout/state-art";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { ROUTES } from "@/lib/routes";
import { STATE_COPY } from "@/lib/state-copy";

import { Textarea } from "@/components/ui/textarea";
import { encodeTokens, listTokenizers } from "@/lib/tauri-commands";
import type { TokenizerInfo, TokenResult } from "@/types/nlp";
import { Card } from "@/components/ui/card";

const COLORS = [
  "bg-primary/15 text-foreground",
  "bg-warning-surface text-warning",
  "bg-success-surface text-success",
  "bg-destructive-surface text-destructive",
  "bg-secondary text-secondary-foreground",
];

let previousModel = "";
let previousSpecialSetting = false;
export default function NlpPage() {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [labMode, setLabMode] = useState<"single" | "compare">("single");
  const compare = labMode === "compare";
  const task = useNlpDownload();
  const [cached, setCached] = useState<TokenizerInfo[]>([]);
  const [cacheLoading, setCacheLoading] = useState(true);
  const [cacheRevision, setCacheRevision] = useState(0);
  const [model, setModel] = useState(previousModel);
  const [pageError, setError] = useState("");
  const active = cached.find((item) => item.model === model);
  const { text, setText } = useNlpWorkspace("/nlp");
  const [special, setSpecial] = useState(previousSpecialSetting);
  useEffect(() => {
    previousSpecialSetting = special;
  }, [special]);
  const [result, setResult] = useState<TokenResult | null>(null);
  const [encoding, setEncoding] = useState(false);
  const [encodeError, setEncodeError] = useState("");
  const [view, setView] = useState<"text" | "pieces" | "ids">("text");
  const [selected, setSelected] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => {
    let alive = true;
    void Promise.resolve()
      .then(() => {
        if (!alive) return null;
        setCacheLoading(true);
        return listTokenizers();
      })
      .then((items) => {
        if (alive && items) {
          setError("");
          setCached(items);
          setModel((current) => (items.some((item) => item.model === current) ? current : (items[0]?.model ?? "")));
        }
      })
      .catch((e) => {
        if (alive) setError(String(e));
      })
      .finally(() => {
        if (alive) setCacheLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [task.info, labMode, cacheRevision]);
  useEffect(() => {
    previousModel = model;
  }, [model]);
  const [previousInput, setPreviousInput] = useState({ active, text, special, labMode });
  if (
    previousInput.active !== active ||
    previousInput.text !== text ||
    previousInput.special !== special ||
    previousInput.labMode !== labMode
  ) {
    setPreviousInput({ active, text, special, labMode });
    setResult(null);
    setSelected(null);
    setPage(0);
    setEncodeError("");
    setEncoding(Boolean(active) && labMode === "single");
  }
  useEffect(() => {
    let cancelled = false;
    if (!active || labMode !== "single") {
      return;
    }
    const cancelScheduled = scheduleDebounced(() => {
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
      cancelScheduled();
    };
  }, [active, text, special, labMode]);
  const token = selected === null ? null : result?.tokens[selected];
  const count = result?.tokens.length ?? 0;
  const gaps = tokenTextGaps(text, result?.tokens ?? []);
  const visible = result?.tokens.slice(page * 500, (page + 1) * 500) ?? [];

  return (
    <PageShell wide>
      <ToolPageHead title="分词实验室" actions={<NlpShareButton />} />
      <div className="mb-4 border-b pb-3">
        <LabModeTabs
          label="实验模式"
          value={labMode}
          onChange={setLabMode}
          options={[
            { value: "single", label: "分词可视化" },
            { value: "compare", label: "分词器对比" },
          ]}
        />
      </div>
      {
        <>
          {pageError && (
            <Alert>
              <AlertDescription className="flex flex-wrap items-center gap-3">
                <span>{pageError}</span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={cacheLoading}
                  onClick={() => setCacheRevision((current) => current + 1)}
                >
                  重试读取分词器
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {!compare && <TokenizerPicker items={cached} value={model} onValueChange={setModel} loading={cacheLoading} />}
          {!cacheLoading && !cached.length && !pageError && (
            <EmptyState
              className="mt-3 py-6"
              illustration={<MissingArt className="w-[160px]" />}
              title={STATE_COPY.missing.title}
              description="在模型仓库下载一个 Tokenizer，这里就能选。"
              quote={STATE_COPY.missing.quote}
              quoteBy={STATE_COPY.missing.quoteBy}
              action={
                <Button asChild>
                  <Link to={ROUTES.modelResources}>{STATE_COPY.missing.action}</Link>
                </Button>
              }
            />
          )}
          <div className={`mt-4 ${labMode === "single" ? "responsive-panels" : "grid gap-5"}`}>
            <Card as="section" className="space-y-4 p-4">
              <div className="flex items-center justify-between">
                <label htmlFor="nlp-text" className="text-sm font-semibold">
                  输入文本
                </label>
                <Button variant="ghost" size="sm" onClick={() => setText("")}>
                  清空文本
                </Button>
              </div>

              <Textarea
                id="nlp-text"
                className={
                  compare
                    ? "h-24 min-h-20 resize-none font-mono text-sm"
                    : "h-[clamp(10rem,26dvh,22rem)] min-h-32 resize-none font-mono text-sm leading-7"
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="输入要分析的文本…"
              />
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">
                  {Array.from(text).length.toLocaleString()} 字符 ·{" "}
                  {new TextEncoder().encode(text).length.toLocaleString()} 字节 / 64 KiB
                </span>
                <div className="flex items-center gap-1">
                  <label className="flex items-center gap-2">
                    <Checkbox checked={special} onCheckedChange={(e) => setSpecial(e === true)} />
                    添加特殊 Token
                  </label>
                  <HelpTooltip label="特殊 Token 说明">
                    特殊 Token 遵循文件内的后处理配置；此处不应用聊天模板。
                  </HelpTooltip>
                </div>
              </div>
            </Card>
            {labMode === "single" && (
              <Card as="section" className="space-y-4 p-4" aria-label="分词结果">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <h2 className="text-sm font-semibold">
                      {result ? `${count.toLocaleString()} Tokens` : "分词可视化"}
                    </h2>
                    <HelpTooltip label="分词可视化说明">
                      点击色块查看详情。字节级分词可能使多个 Token 对应同一汉字或
                      emoji；文本视图会重复显示对应字符，以保留每个 Token 的边界。
                    </HelpTooltip>
                  </div>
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
                    <span className="text-muted-foreground">选择已缓存分词器后查看结果。</span>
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
                          <Button
                            variant="ghost"
                            size="bare"
                            key={index}
                            type="button"
                            aria-label={`Token ${index}: ${piece.id}`}
                            aria-pressed={selected === index}
                            onClick={() => setSelected(index)}
                            tooltip={`#${index} · ID ${piece.id} · ${piece.token} · [${piece.start}, ${piece.end})`}
                            className={`${COLORS[index % COLORS.length]} mx-px cursor-pointer rounded px-1 py-1 ${selected === index ? "ring-foreground ring-2" : ""}`}
                          >
                            {label}
                          </Button>
                        </Fragment>
                      );
                    })
                  )}
                  {view === "text" && result && !encoding && (page + 1) * 500 >= count && gaps.after}
                </div>
                {count > 500 && (
                  <div className="flex items-center justify-between text-xs">
                    <Button
                      ref={previousRef}
                      variant="outline"
                      size="sm"
                      disabled={page === 0}
                      onClick={(e) => navigate("previous", e.currentTarget, () => setPage(page - 1))}
                    >
                      上一页
                    </Button>
                    <span>
                      {page + 1} / {Math.ceil(count / 500)} · 每页 500 Tokens
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={(page + 1) * 500 >= count}
                      ref={nextRef}
                      onClick={(e) => navigate("next", e.currentTarget, () => setPage(page + 1))}
                    >
                      下一页
                    </Button>
                  </div>
                )}
                {token && (
                  <dl className="responsive-metrics bg-muted/30 rounded-lg p-3 text-sm">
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
                    <div className="col-span-full">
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
              </Card>
            )}
          </div>
          <div className="mt-4">
            <TextTransfer text={text} source={compare ? "分词器对比" : "分词可视化"} />
          </div>
          {labMode === "compare" && <TokenizerComparison text={text} cached={cached} special={special} />}
        </>
      }
    </PageShell>
  );
}
