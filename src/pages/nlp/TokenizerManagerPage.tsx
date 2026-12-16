import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { useEffect, useState } from "react";
import { Info } from "@/components/ui/fluent-icons";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { useNlpDownload, startNlpDownload, cancelNlpDownload } from "@/lib/nlp-download";

import { HelpTooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { listTokenizers, getNlpCacheSettings } from "@/lib/tauri-commands";
import type { TokenizerInfo, TokenizerSource } from "@/types/nlp";
import { Card } from "@/components/ui/card";
import { Link } from "react-router-dom";
const SOURCE_KEY = "lml-nlp-source";
function initialSource(): TokenizerSource {
  try {
    return localStorage.getItem(SOURCE_KEY) === "hf-mirror" ? "hf-mirror" : "huggingface";
  } catch {
    return "huggingface";
  }
}
export default function TokenizerManagerPage() {
  const task = useNlpDownload();
  const [model, setModel] = useState(task.model || "");
  const [source, setSource] = useState<TokenizerSource>(task.busy ? (task.source ?? initialSource()) : initialSource());
  const [cached, setCached] = useState<TokenizerInfo[]>([]);
  const [cacheDirectory, setCacheDirectory] = useState("");
  const [pageError, setError] = useState("");
  const [browse, setBrowse] = useState("");
  const [search, setSearch] = useState("");
  const active = cached.find((item) => item.model === browse) ?? task.info;
  const loading = task.busy,
    error = task.error || pageError;
  useEffect(() => {
    let alive = true;
    void Promise.all([listTokenizers(), getNlpCacheSettings()])
      .then(([items, settings]) => {
        if (alive) {
          setCached(items);
          setCacheDirectory(settings.directory);
        }
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [task.info]);
  function load(id = model) {
    setError("");
    void startNlpDownload(id, source);
  }
  const filteredCached = cached.filter((item) =>
    (item.model + item.algorithm).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div>
      <Card as="section" className="space-y-4 p-4" aria-label="Tokenizer 配置">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <div className="min-w-64 flex-1 space-y-2">
            <div className="flex items-center gap-1">
              <label htmlFor="nlp-model" className="text-sm font-medium">
                Hugging Face 模型
              </label>
              <HelpTooltip label="Tokenizer 加载说明">
                支持 tokenizer.json、SentencePiece 和独立词表。仅下载分词器，不下载模型权重；首次转换会在本机准备 Python
                运行时，不执行仓库代码。
              </HelpTooltip>
            </div>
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
            <NativeSelect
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
              <NativeSelectOption value="huggingface">huggingface.co</NativeSelectOption>
              <NativeSelectOption value="hf-mirror">hf-mirror.com</NativeSelectOption>
            </NativeSelect>
          </div>
          <Button type="submit" disabled={loading || !model.trim()}>
            {loading ? "正在加载…" : "加载 Tokenizer"}
          </Button>
        </form>

        {error && (
          <Alert variant={error.includes("桌面应用") ? "default" : "destructive"}>
            <Info className="size-4" />
            <AlertTitle>{error.includes("桌面应用") ? "需要桌面应用" : "Tokenizer 加载失败"}</AlertTitle>
            <AlertDescription>{error.replace(/^Error: /, "")}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <label htmlFor="nlp-cache" className="text-sm">
            本地缓存（{cached.length}）
          </label>
          <NativeSelect
            id="nlp-cache"
            className="bg-background h-9 max-w-full rounded-md border px-3 text-sm"
            disabled={loading || !cached.length}
            value={active?.model ?? ""}
            onChange={(e) => {
              setBrowse(e.target.value);
            }}
          >
            <NativeSelectOption value="">选择已缓存的 Tokenizer</NativeSelectOption>
            {cached.map((item) => (
              <NativeSelectOption key={item.model} value={item.model}>
                {item.model} · {item.algorithm} · {(item.bytes / 1048576).toFixed(1)} MiB
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <span className="text-muted-foreground text-xs break-all">
            {cacheDirectory || "缓存目录在桌面应用中读取"} · 两个下载源共用缓存
          </span>
          <Link to="/settings/data?tab=nlp-cache" className="text-sm underline underline-offset-4">
            缓存设置
          </Link>
          <Link to="/settings/data?tab=downloads" className="text-sm underline underline-offset-4">
            网络代理设置
          </Link>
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
      </Card>

      <section className="mt-4 space-y-3 rounded-xl border p-4" aria-label="分词器缓存列表">
        <Input
          aria-label="搜索分词器"
          placeholder="搜索模型名称或算法"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {task.model && (
          <div className="space-y-2 rounded-lg border p-3" role="status">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium break-all">{task.model}</p>
              {task.busy && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={task.progress?.phase === "cancelling"}
                  onClick={() => void cancelNlpDownload()}
                >
                  {task.progress?.phase === "cancelling" ? "正在取消…" : "取消下载"}
                </Button>
              )}
            </div>
            {task.progress ? (
              <>
                <p className="text-sm">
                  {(
                    {
                      waiting: "等待任务",
                      cancelling: "正在取消",
                      connecting: "正在连接下载源",
                      inspecting: "正在分析仓库",
                      converting: "正在加载并转换分词器",
                      downloading: "正在下载",
                      validating: "正在校验 Tokenizer",
                      saving: "正在写入缓存",
                      complete: "已完成",
                      failed: "下载失败",
                    } as Record<string, string>
                  )[task.progress.phase] ?? "正在处理"}{" "}
                  · {task.model}
                </p>
                {task.progress.detail && (
                  <p className="text-muted-foreground text-xs break-all">{task.progress.detail}</p>
                )}
                <Progress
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
              </>
            ) : (
              <p className="text-muted-foreground text-xs">
                {task.cancelled ? "已取消下载" : task.error ? "下载失败" : "已缓存 · Tokenizer"}
              </p>
            )}
          </div>
        )}
        <div className="responsive-cards">
          {filteredCached.map((item) => (
            <Button
              variant="ghost"
              size="bare"
              key={item.model}
              className="interactive-card rounded-lg border p-4 text-left"
              onClick={() => setBrowse(item.model)}
              aria-pressed={active?.model === item.model}
            >
              <p className="font-medium break-all">{item.model}</p>
              <p className="text-muted-foreground mt-2 text-xs">
                {item.algorithm} · 词表 {item.vocab_size.toLocaleString()} · {(item.bytes / 1048576).toFixed(1)} MiB
              </p>
            </Button>
          ))}
        </div>
        {!cached.length ? (
          <EmptyState
            className="py-6"
            illustration={<DrawerArt className="w-[160px]" />}
            title={STATE_COPY.empty.title}
            description="下载过的 Tokenizer 会缓存到这里，切换页面也不会重下。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
          />
        ) : filteredCached.length === 0 ? (
          <EmptyState
            className="py-6"
            illustration={<SearchArt className="w-[160px]" />}
            title={STATE_COPY["no-results"].title}
            description={`没有模型名称或算法包含「${search.trim()}」。`}
            quote={STATE_COPY["no-results"].quote}
            quoteBy={STATE_COPY["no-results"].quoteBy}
            action={
              <Button type="button" variant="outline" size="sm" onClick={() => setSearch("")}>
                {STATE_COPY["no-results"].action}
              </Button>
            }
          />
        ) : null}
      </section>
    </div>
  );
}
