import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, Upload, Plus, MessagesSquare } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { StaggerList } from "@/components/layout/motion";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { listTokenizers, encodeTokens } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools-constants";
import {
  chatSegments,
  DEMO_TEMPLATE,
  loadChatMetadata,
  renderChatInWorker,
  type ChatMessage,
  type ChatMetadata,
} from "@/lib/nlp-chat";
import type { TokenizerInfo } from "@/types/nlp";
import { CHAT_EXAMPLES, chatBudget, parseChatMessages, readChatDraft, saveChatDraft } from "@/lib/nlp-chat-draft";
import { downloadNlpJson } from "@/lib/nlp-tokenizer-report";

export default function ChatTemplatePage() {
  const { text } = useNlpWorkspace();
  const [initial] = useState(readChatDraft);
  const [messages, setMessages] = useState<ChatMessage[]>(
    initial?.messages ?? [
      { role: "system", content: "你是一个友好的助手。" },
      { role: "user", content: text },
    ],
  );
  const [cached, setCached] = useState<TokenizerInfo[]>([]);
  const [model, setModel] = useState(initial?.model ?? "");
  const [source, setSource] = useState(initial?.source ?? "hf-mirror");
  const [metadata, setMetadata] = useState<ChatMetadata | null>(initial?.metadata ?? null);
  const [mode, setMode] = useState(initial?.mode ?? "demo");
  const [variant, setVariant] = useState(initial?.variant ?? "default");
  const [generationPrompt, setGenerationPrompt] = useState(initial?.generationPrompt ?? true);
  const [enableThinking, setEnableThinking] = useState(initial?.enableThinking ?? true);
  const [contextLimit, setContextLimit] = useState(initial?.contextLimit ?? 8192);
  const [outputReserve, setOutputReserve] = useState(initial?.outputReserve ?? 1024);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cost, setCost] = useState<{ total: number; body: number } | null>(null);
  const [costError, setCostError] = useState("");
  const template = mode === "demo" ? DEMO_TEMPLATE : (metadata?.templates[variant] ?? "");
  const specialTokens =
    mode === "demo" ? { bos_token: "<|im_start|>", eos_token: "<|im_end|>" } : (metadata?.special_tokens ?? {});
  const tokenSignature = JSON.stringify(specialTokens);
  const budget = cost ? chatBudget(cost.total, contextLimit, outputReserve) : null;
  useEffect(() => {
    saveChatDraft({
      messages,
      model,
      source,
      metadata,
      mode,
      variant,
      generationPrompt,
      enableThinking,
      contextLimit,
      outputReserve,
    });
  }, [messages, model, source, metadata, mode, variant, generationPrompt, enableThinking, contextLimit, outputReserve]);
  useEffect(() => {
    if (isTauriRuntime())
      void listTokenizers()
        .then(setCached)
        .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    let cancelled = false;
    setOutput("");
    setCost(null);
    setError("");
    if (!template) {
      setBusy(false);
      return;
    }
    setBusy(true);
    const timer = window.setTimeout(() => {
      void renderChatInWorker({
        template,
        messages,
        specialTokens: JSON.parse(tokenSignature) as Record<string, string>,
        generationPrompt,
        enableThinking,
      })
        .then((result) => {
          if (!cancelled) setOutput(result);
        })
        .catch((e) => {
          if (!cancelled) setError(`模板渲染失败：${String(e)}`);
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [template, messages, tokenSignature, generationPrompt, enableThinking]);
  useEffect(() => {
    let cancelled = false;
    setCost(null);
    setCostError("");
    if (!model || !output || !isTauriRuntime()) return;
    void Promise.all([
      encodeTokens(model, output, false),
      encodeTokens(model, messages.map((m) => m.content).join(""), false),
    ])
      .then(([full, body]) => {
        if (!cancelled) setCost({ total: full.tokens.length, body: body.tokens.length });
      })
      .catch((e) => {
        if (!cancelled) setCostError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [model, output, messages]);
  async function load() {
    setLoading(true);
    setError("");
    setMetadata(null);
    setMode("model");
    try {
      const result = await loadChatMetadata(model, source);
      setMetadata(result);
      setVariant("default" in result.templates ? "default" : Object.keys(result.templates)[0]);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  function update(index: number, patch: Partial<ChatMessage>) {
    setMessages((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }
  function importMessages(raw: string) {
    try {
      const values = parseChatMessages(raw);
      setMessages(values);
      setImportError("");
      setNotice(`已导入 ${values.length} 条消息`);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
      setNotice("");
    }
  }
  function moveMessage(index: number, delta: number) {
    setMessages((items) => {
      const next = [...items];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }
  return (
    <PageShell wide>
      <ToolPageHead
        kicker="NLP 工具箱"
        title="Chat Template 预览"
        lead="编辑多轮消息，检查模型实际接收到的序列化文本、分隔标记与 Token 开销。"
      />
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label>
            模板来源{" "}
            <select
              aria-label="模板来源"
              className="bg-background rounded border p-2"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              disabled={loading}
            >
              <option value="demo">ChatML 风格教学示例</option>
              <option value="model">模型仓库模板</option>
            </select>
          </label>
          <label>
            已缓存模型{" "}
            <select
              aria-label="模板模型"
              className="bg-background max-w-80 rounded border p-2"
              value={model}
              disabled={loading}
              onChange={(e) => {
                setModel(e.target.value);
                setMetadata(null);
              }}
            >
              <option value="">选择模型</option>
              {cached.map((item) => (
                <option key={item.model}>{item.model}</option>
              ))}
            </select>
          </label>
          <select
            aria-label="模板下载源"
            className="bg-background rounded border p-2"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            disabled={loading}
          >
            <option value="hf-mirror">hf-mirror.com</option>
            <option value="huggingface">huggingface.co</option>
          </select>
          <Button onClick={() => void load()} disabled={!model || loading || !isTauriRuntime()}>
            {loading ? "读取模板中…" : "读取模型模板"}
          </Button>
          {mode === "model" && metadata && (
            <select
              aria-label="模板变体"
              className="bg-background rounded border p-2"
              value={variant}
              onChange={(e) => setVariant(e.target.value)}
            >
              {Object.keys(metadata.templates).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
        </div>
        <Alert role="note">
          <AlertDescription>
            {mode === "demo"
              ? "当前是固定教学示例，不代表任何模型的实际 Chat Template。选择缓存模型后也可用它测量此示例文本的 Token 数。"
              : "模型模板按 Tokenizer 缓存的 commit 读取并缓存，两个下载源共用。仅支持文本消息；模板要求 tools、多模态输入或使用不受支持的 Jinja 特性时会报告错误。"}
            {!isTauriRuntime() && " 模型模板下载与 Token 计数需在桌面应用中使用。"}
          </AlertDescription>
        </Alert>
        {metadata && mode === "model" && (
          <p className="text-muted-foreground text-xs break-all">
            {metadata.model} · commit {metadata.revision}
          </p>
        )}
        <div className="flex flex-wrap gap-5 text-sm">
          <label>
            <input type="checkbox" checked={generationPrompt} onChange={(e) => setGenerationPrompt(e.target.checked)} />{" "}
            add_generation_prompt（添加助手起始提示）
          </label>
          <label>
            <input type="checkbox" checked={enableThinking} onChange={(e) => setEnableThinking(e.target.checked)} />{" "}
            enable_thinking（仅模板支持时生效）
          </label>
        </div>
      </section>
      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-medium">
              <MessagesSquare className="size-4" />
              消息编辑器 <span className="text-muted-foreground font-mono text-xs">{messages.length} / 64</span>
            </h2>
            <Button
              variant="outline"
              onClick={() => setMessages((items) => [...items, { role: "user", content: text }])}
              disabled={messages.length >= 64}
            >
              追加共享文本
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs">示例</span>
            {CHAT_EXAMPLES.map((example) => (
              <Button
                key={example.label}
                size="sm"
                variant="outline"
                onClick={() => {
                  setMessages(example.messages.map((message) => ({ ...message })));
                  setNotice(`已载入${example.label}示例`);
                }}
              >
                {example.label}
              </Button>
            ))}
          </div>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">导入 / 导出消息 JSON</summary>
            <div className="mt-3 space-y-3">
              <p className="text-muted-foreground text-xs">
                支持消息数组或 {"{ messages: [...] }"}；仅 role、content 文本字段。导入成功后替换当前消息，最多 64
                条，文件最多 256 KiB。
              </p>
              <Textarea
                aria-label="导入消息 JSON"
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={'[{"role":"user","content":"你好"}]'}
                className="min-h-28 font-mono text-xs"
              />
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                className="hidden"
                aria-label="选择消息 JSON 文件"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (file.size > 256 * 1024) {
                    setImportError("JSON 文件上限为 256 KiB");
                    return;
                  }
                  void file
                    .text()
                    .then(importMessages)
                    .catch(() => setImportError("无法读取 JSON 文件"));
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!importText.trim()} onClick={() => importMessages(importText)}>
                  应用 JSON
                </Button>
                <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
                  <Upload className="size-4" />
                  选择文件
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!messages.length}
                  onClick={() => downloadNlpJson("chat-messages.json", messages)}
                >
                  <Download className="size-4" />
                  导出消息
                </Button>
              </div>
              {importError && (
                <Alert variant="destructive">
                  <AlertDescription>{importError}</AlertDescription>
                </Alert>
              )}
            </div>
          </details>
          {notice && (
            <p role="status" className="text-muted-foreground text-xs">
              {notice}
            </p>
          )}
          <StaggerList className="space-y-3">
            {messages.map((message, index) => (
              <div key={index} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground text-xs">{index + 1}</span>
                  <select
                    aria-label={`消息 ${index + 1} 角色`}
                    className="bg-background rounded border p-2 text-sm"
                    value={message.role}
                    onChange={(e) => update(index, { role: e.target.value as ChatMessage["role"] })}
                  >
                    <option>system</option>
                    <option>user</option>
                    <option>assistant</option>
                  </select>
                  <span className="text-muted-foreground flex-1 text-right font-mono text-xs">
                    {Array.from(message.content).length} 字符
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`上移消息 ${index + 1}`}
                    disabled={index === 0}
                    onClick={() => moveMessage(index, -1)}
                  >
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`下移消息 ${index + 1}`}
                    disabled={index === messages.length - 1}
                    onClick={() => moveMessage(index, 1)}
                  >
                    <ArrowDown className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`删除消息 ${index + 1}`}
                    onClick={() => setMessages((items) => items.filter((_, i) => i !== index))}
                  >
                    删除
                  </Button>
                </div>
                <Textarea
                  aria-label={`消息 ${index + 1} 内容`}
                  value={message.content}
                  onChange={(e) => update(index, { content: e.target.value })}
                  className="min-h-24 font-mono"
                />
              </div>
            ))}
          </StaggerList>
          <Button
            variant="outline"
            disabled={messages.length >= 64}
            onClick={() =>
              setMessages((items) => [
                ...items,
                { role: items.at(-1)?.role === "user" ? "assistant" : "user", content: "" },
              ])
            }
          >
            <Plus className="size-4" />
            添加消息
          </Button>
          <p className="text-muted-foreground text-xs">消息、模板选择与预算在本次应用会话中保留，刷新后清空。</p>
        </section>
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">序列化结果</h2>
            <span className="text-muted-foreground font-mono text-xs">
              {Array.from(output).length.toLocaleString()} 字符 ·{" "}
              {new TextEncoder().encode(output).length.toLocaleString()} 字节
            </span>
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {busy && <p role="status">正在渲染…</p>}
          {!template && !loading && !error && <p className="text-muted-foreground text-sm">选择模型后读取模板。</p>}
          <pre
            aria-label="模板渲染结果"
            className="bg-background max-h-[36rem] min-h-60 overflow-auto rounded-lg border p-4 text-sm break-all whitespace-pre-wrap"
          >
            {chatSegments(output, Object.values(specialTokens)).map((part, i) =>
              part.marker ? (
                <mark key={i} className="bg-primary/15 text-foreground rounded px-0.5">
                  {part.text}
                </mark>
              ) : (
                part.text
              ),
            )}
          </pre>
          <p className="text-muted-foreground text-xs">
            高亮配置中的特殊 Token 文本及 &lt;|…|&gt; 形式标记；消息正文中相同字面量也会高亮，不代表它们一定是角色边界。
          </p>
          {cost && (
            <dl className="grid grid-cols-3 divide-x rounded-lg border py-3 text-center text-sm">
              <div>
                <dt className="text-muted-foreground text-xs">完整输入</dt>
                <dd className="mt-1 font-mono text-xl">{cost.total}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">纯正文拼接</dt>
                <dd className="mt-1 font-mono text-xl">{cost.body}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">模板净增</dt>
                <dd className="mt-1 font-mono text-xl">{cost.total - cost.body}</dd>
              </div>
            </dl>
          )}
          <div className="space-y-3 rounded-lg border p-3">
            <h3 className="text-sm font-medium">上下文预算</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                总预算（Tokens）
                <input
                  type="number"
                  min={1}
                  max={2000000}
                  aria-label="对话上下文预算"
                  value={contextLimit}
                  onChange={(e) =>
                    setContextLimit(Math.max(1, Math.min(2000000, Math.floor(Number(e.target.value) || 1))))
                  }
                  className="bg-background block w-full rounded border p-2 font-mono"
                />
              </label>
              <label className="space-y-1">
                预留回答（Tokens）
                <input
                  type="number"
                  min={0}
                  max={2000000}
                  aria-label="预留回答 Token"
                  value={outputReserve}
                  onChange={(e) =>
                    setOutputReserve(Math.max(0, Math.min(2000000, Math.floor(Number(e.target.value) || 0))))
                  }
                  className="bg-background block w-full rounded border p-2 font-mono"
                />
              </label>
            </div>
            {budget ? (
              <>
                <progress aria-label="上下文预算使用量" className="h-2 w-full" max={100} value={budget.percentage} />
                <p className={`text-xs ${budget.remaining < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                  {budget.remaining < 0
                    ? `超出预算 ${-budget.remaining} Tokens`
                    : `还可容纳 ${budget.remaining} Tokens`}{" "}
                  · 已含预留回答
                </p>
              </>
            ) : (
              <p className="text-muted-foreground text-xs">选择已缓存模型后，按真实分词结果计算占用。</p>
            )}
            <p className="text-muted-foreground text-xs">预算由你设置，不代表模型实际上下文上限；不会自动截断消息。</p>
          </div>
          {costError && (
            <Alert variant="destructive">
              <AlertDescription>Token 计数失败：{costError}</AlertDescription>
            </Alert>
          )}
          <p className="text-muted-foreground text-xs">
            计数不额外添加特殊 Token，避免重复
            BOS/EOS。净增是相对无分隔正文拼接的差值，包含边界变化，不等于独立可加的每条消息成本。
          </p>
          {output && <TextTransfer text={output} source="Chat Template 预览" />}
          <details>
            <summary className="cursor-pointer text-sm">查看模板源码</summary>
            <pre className="mt-3 max-h-60 overflow-auto text-xs break-all whitespace-pre-wrap">{template}</pre>
          </details>
        </section>
      </div>
    </PageShell>
  );
}
