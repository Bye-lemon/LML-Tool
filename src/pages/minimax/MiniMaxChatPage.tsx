import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  ThreadPrimitive,
  MessagePrimitive,
  ComposerPrimitive,
  ActionBarPrimitive,
  useAuiState,
  type ThreadMessageLike,
  type ReasoningMessagePartProps,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { MarkdownTextPrimitive, type CodeHeaderProps } from "@assistant-ui/react-markdown";
import { Copy, History, MessageSquare, Plus, RotateCcw, Send, Settings2, Square } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { minimaxChat, type ChatMessage, type ChatState, type ChatThread } from "@/lib/minimax-chat";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import "./minimax-chat.css";
import { ChatVoiceProvider, ChatVoiceInput, ChatSpeechAction, ChatVoiceSettings, useChatVoice } from "./ChatVoice";

function convertMessage(message: ChatMessage): ThreadMessageLike {
  return {
    id: message.id,
    role: message.role,
    content:
      message.role === "user"
        ? message.text
        : [
            ...(message.reasoning ? [{ type: "reasoning" as const, text: message.reasoning }] : []),
            ...(message.tools ?? []).map((tool) => ({
              type: "tool-call" as const,
              toolCallId: tool.id,
              toolName: tool.name,
              args: tool.args,
              argsText: JSON.stringify(tool.args),
              ...(tool.result !== undefined ? { result: tool.result, isError: tool.status === "error" } : {}),
            })),
            { type: "text" as const, text: message.text },
          ],
    createdAt: new Date(message.createdAt),
    ...(message.role === "assistant"
      ? {
          status:
            message.status === "running"
              ? { type: "running" as const }
              : message.status === "complete"
                ? { type: "complete" as const, reason: "stop" as const }
                : {
                    type: "incomplete" as const,
                    reason: message.status === "stopped" ? ("cancelled" as const) : ("error" as const),
                    error: message.error ?? "生成失败",
                  },
        }
      : {}),
    metadata: { custom: { notice: message.error ?? "", failed: message.status === "error" } },
  };
}
function CodeHeader({ language, code }: CodeHeaderProps) {
  const [notice, setNotice] = useState("");
  return (
    <div className="mmx-code-header flex flex-wrap items-center justify-between gap-2 px-3 py-1">
      <span className="text-muted-foreground text-xs">{language || "代码"}</span>
      <div className="flex items-center gap-2">
        <span role="status" className="text-muted-foreground text-xs">
          {notice}
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void navigator.clipboard.writeText(code).then(
              () => setNotice("已复制"),
              () => setNotice("复制失败"),
            )
          }
        >
          复制代码
        </Button>
      </div>
    </div>
  );
}
function Markdown() {
  const reduced = useWindowsReducedMotion();
  return (
    <MarkdownTextPrimitive
      className="mmx-markdown"
      smooth={!reduced}
      components={{
        CodeHeader,
        a: ({ children, href }) => (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        ),
      }}
    />
  );
}
function UserMessage() {
  return (
    <MessagePrimitive.Root className="bg-muted ml-auto max-w-[90%] rounded-xl px-4 py-3">
      <p className="text-muted-foreground mb-1 text-xs">你</p>
      <div className="break-words whitespace-pre-wrap">
        <MessagePrimitive.Parts />
      </div>
      <ActionBarPrimitive.Root className="mt-2">
        <ActionBarPrimitive.Copy asChild>
          <Button variant="ghost" size="sm">
            <Copy className="size-3" aria-hidden="true" />
            复制
          </Button>
        </ActionBarPrimitive.Copy>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}
function AssistantMessage() {
  const message = useAuiState((s) => s.message);
  const notice = String(message.metadata.custom?.notice ?? "");
  const failed = message.metadata.custom?.failed === true;
  return (
    <MessagePrimitive.Root className="animate-fade-in min-w-0 space-y-3">
      <p className="text-muted-foreground text-xs">MiniMax</p>
      <MessagePrimitive.Parts components={{ Text: Markdown, Reasoning: Reasoning, tools: { Fallback: ToolCall } }} />
      {message.status?.type === "running" && (
        <p role="status" className="text-muted-foreground text-sm">
          正在生成…
        </p>
      )}
      {notice && (
        <p
          role={failed ? "alert" : "status"}
          className={failed ? "text-destructive text-sm" : "text-muted-foreground text-sm"}
        >
          {notice}
        </p>
      )}
      <ActionBarPrimitive.Root hideWhenRunning className="flex flex-wrap gap-2">
        <ChatSpeechAction
          id={message.id}
          text={message.content
            .filter((p) => p.type === "text")
            .map((p) => p.text)
            .join("\n")}
        />
        <ActionBarPrimitive.Copy asChild>
          <Button variant="ghost" size="sm">
            <Copy className="size-3" aria-hidden="true" />
            复制
          </Button>
        </ActionBarPrimitive.Copy>
        {message.isLast && (
          <ActionBarPrimitive.Reload asChild>
            <Button variant="ghost" size="sm">
              <RotateCcw className="size-3" aria-hidden="true" />
              重新生成
            </Button>
          </ActionBarPrimitive.Reload>
        )}
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}
function Reasoning({ text }: ReasoningMessagePartProps) {
  return (
    <details className="text-muted-foreground rounded-lg border px-3 py-2 text-sm">
      <summary className="cursor-pointer">思考过程</summary>
      <p className="mt-2 whitespace-pre-wrap">{text}</p>
    </details>
  );
}
function ToolCall({ toolName, args, result, isError }: ToolCallMessagePartProps) {
  return (
    <details className="rounded-lg border px-3 py-2 text-sm">
      <summary className="cursor-pointer">
        {toolName === "web_search" ? "联网搜索" : toolName === "subscription_status" ? "查询订阅状态" : toolName} ·{" "}
        {result === undefined ? "正在调用" : isError ? "失败" : "完成"}
      </summary>
      <pre className="mt-2 overflow-auto whitespace-pre-wrap">{JSON.stringify(args, null, 2)}</pre>
      {result !== undefined && (
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap">
          {typeof result === "string" ? result : JSON.stringify(result, null, 2)}
        </pre>
      )}
    </details>
  );
}
function ChatConversation({ thread }: { thread: ChatThread }) {
  const [voiceBusy, setVoiceBusy] = useState(false);
  const running = thread.messages.some((message) => message.status === "running");
  const runtime = useExternalStoreRuntime<ChatMessage>({
    messages: thread.messages,
    isRunning: running,
    isSendDisabled: thread.messages.length >= 998 || voiceBusy,
    convertMessage,
    onNew: async (message) => {
      const text = message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      await minimaxChat.send(thread.id, text);
    },
    onCancel: async () => {
      minimaxChat.stop(thread.id);
    },
    onReload: (parentId) => minimaxChat.reload(thread.id, parentId),
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ChatVoiceProvider>
        <ThreadPrimitive.Root className="flex h-full min-h-0 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div className="min-w-0">
              <h2 className="truncate font-medium">{thread.title}</h2>
              <p className="text-muted-foreground font-mono text-xs break-all">{thread.model}</p>
            </div>
            <ChatSettings thread={thread} disabled={running} />
          </div>
          <ThreadPrimitive.Viewport className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
            <div className="mx-auto flex max-w-3xl flex-col gap-7">
              <ThreadPrimitive.Empty>
                <div className="text-muted-foreground flex min-h-48 flex-col items-center justify-center gap-3">
                  <MessageSquare className="size-9" aria-hidden="true" />
                  <p>输入消息开始对话</p>
                </div>
              </ThreadPrimitive.Empty>
              <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
            </div>
          </ThreadPrimitive.Viewport>
          <div className="shrink-0 border-t p-3">
            <ComposerPrimitive.Root className="bg-background focus-within:border-primary mx-auto max-w-3xl space-y-2 rounded-lg border p-3">
              <ComposerPrimitive.Input
                aria-label="消息"
                maxLength={100000}
                minRows={1}
                maxRows={6}
                placeholder="输入消息，Enter 发送，Shift+Enter 换行"
                className="max-h-40 min-h-10 w-full resize-none bg-transparent outline-none"
              />
              {thread.messages.length >= 998 && (
                <p role="status" className="text-muted-foreground text-sm">
                  当前会话达到消息上限，请新建会话。
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-muted-foreground text-xs">消息将发送至 MiniMax，并使用账户额度。</span>
                <div className="ml-auto flex items-center gap-2">
                  <ChatVoiceInput disabled={running || thread.messages.length >= 998} onBusyChange={setVoiceBusy} />
                  {running ? (
                    <ComposerPrimitive.Cancel asChild>
                      <Button variant="outline">
                        <Square className="size-4" aria-hidden="true" />
                        停止生成
                      </Button>
                    </ComposerPrimitive.Cancel>
                  ) : voiceBusy ? (
                    <Button disabled>
                      <Send className="size-4" aria-hidden="true" />
                      发送
                    </Button>
                  ) : (
                    <ComposerPrimitive.Send asChild>
                      <Button>
                        <Send className="size-4" aria-hidden="true" />
                        发送
                      </Button>
                    </ComposerPrimitive.Send>
                  )}
                </div>
              </div>
            </ComposerPrimitive.Root>
          </div>
        </ThreadPrimitive.Root>
      </ChatVoiceProvider>
    </AssistantRuntimeProvider>
  );
}
function ChatSettings({ thread, disabled }: { thread: ChatThread; disabled: boolean }) {
  const voice = useChatVoice();
  const [speech, setSpeech] = useState({ voice: voice.voice, speed: voice.speed });
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState({
    model: thread.model,
    system: thread.system,
    maxTokens: thread.maxTokens,
    temperature: thread.temperature,
    toolsEnabled: thread.toolsEnabled ?? false,
  });
  const valid =
    !!settings.model.trim() &&
    settings.model.length <= 128 &&
    !/\s/.test(settings.model.trim()) &&
    !settings.model.startsWith("-") &&
    Number.isInteger(settings.maxTokens) &&
    settings.maxTokens >= 1 &&
    settings.maxTokens <= 32768 &&
    settings.temperature > 0 &&
    settings.temperature <= 1;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setSpeech({ voice: voice.voice, speed: voice.speed });
        if (next)
          setSettings({
            model: thread.model,
            system: thread.system,
            maxTokens: thread.maxTokens,
            temperature: thread.temperature,
            toolsEnabled: thread.toolsEnabled ?? false,
          });
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          <Settings2 className="size-4" aria-hidden="true" />
          模型与设置
        </Button>
      </DialogTrigger>
      <DialogContent className="mmx-chat-settings">
        <DialogHeader>
          <DialogTitle>对话设置</DialogTitle>
          <DialogDescription>模型参数用于后续生成；音色与语速用于回答播报。</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <label className="block space-y-1">
            <span>模型 ID</span>
            <Input
              aria-describedby="mmx-model-help"
              value={settings.model}
              onChange={(e) => setSettings({ ...settings, model: e.target.value })}
            />
          </label>
          <p id="mmx-model-help" className="text-muted-foreground text-xs">
            默认 MiniMax-M3，其他 ID 的可用性由当前账户决定。
          </p>
          <label className="block space-y-1">
            <span>系统提示词</span>
            <Textarea
              value={settings.system}
              maxLength={100000}
              className="min-h-20"
              onChange={(e) => setSettings({ ...settings, system: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span>最大输出 tokens</span>
              <Input
                type="number"
                min={1}
                max={32768}
                value={settings.maxTokens}
                onChange={(e) => setSettings({ ...settings, maxTokens: Number(e.target.value) })}
              />
            </label>
            <label className="space-y-1">
              <span>温度</span>
              <Input
                type="number"
                min={0.01}
                max={1}
                step={0.1}
                value={settings.temperature}
                onChange={(e) => setSettings({ ...settings, temperature: Number(e.target.value) })}
              />
            </label>
          </div>
          <p className="text-muted-foreground text-xs">tokens 限制回答长度；温度越低，回答通常越稳定。</p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.toolsEnabled}
              onChange={(e) => setSettings({ ...settings, toolsEnabled: e.target.checked })}
            />
            允许联网搜索与查询订阅
          </label>
          <p className="text-muted-foreground text-sm leading-relaxed">
            开启后模型可自动调用这两项 MMX 工具；搜索词会发送至 MiniMax，并使用账户额度。
          </p>
          <ChatVoiceSettings
            voice={speech.voice}
            speed={speech.speed}
            onChange={(voice, speed) => setSpeech({ voice, speed })}
            disabled={voice.busy}
          />
          {!valid && (
            <p role="alert" className="text-destructive text-sm">
              模型 ID 不含空白；最大输出为 1–32768；温度大于 0 且不超过 1。
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button
            disabled={!valid}
            onClick={() => {
              minimaxChat.settings(thread.id, { ...settings, model: settings.model.trim() });
              voice.configure(speech.voice, speech.speed);
              setOpen(false);
            }}
          >
            保存设置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function ConversationList({ state, select }: { state: ChatState; select: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const list = [...state.threads]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((t) => t.title.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Button
        variant="outline"
        disabled={!state.loaded || state.threads.length >= 200}
        onClick={() => minimaxChat.create()}
      >
        <Plus className="size-4" aria-hidden="true" />
        新建会话
      </Button>
      <Input aria-label="搜索会话" placeholder="搜索会话" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain">
        <StaggerList className="space-y-1">
          {list.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`focus-windows w-full rounded-md border px-3 py-3 text-left transition-colors ${state.activeId === t.id ? "border-primary/40 bg-primary/10" : "hover:bg-muted border-transparent"}`}
              aria-current={state.activeId === t.id ? "true" : undefined}
              onClick={() => select(t.id)}
            >
              <p className="truncate text-sm font-medium">{t.title}</p>
              <p className="text-muted-foreground mt-1 text-xs">
                {t.messages.some((message) => message.status === "running")
                  ? "正在生成…"
                  : new Date(t.updatedAt).toLocaleString()}
              </p>
            </button>
          ))}
        </StaggerList>
        {!list.length && (
          <p className="text-muted-foreground py-6 text-center text-sm">{search ? "没有匹配的会话" : "暂无会话"}</p>
        )}
      </div>
      {state.threads.length >= 200 && <p className="text-muted-foreground text-xs">最多保存 200 个会话。</p>}
    </div>
  );
}
export default function MiniMaxChatPage() {
  const state = useSyncExternalStore(minimaxChat.subscribe, minimaxChat.snapshot);
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    void minimaxChat.load();
  }, []);
  const thread = state.threads.find((t) => t.id === state.activeId);
  return (
    <PageShell className="animate-fade-in flex h-[calc(100dvh-4rem)] min-h-0 flex-col gap-3">
      <ToolPageHead
        title="MiniMax 工作台 · 对话"
        actions={
          <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" className="@min-[800px]/page:hidden">
                <History className="size-4" aria-hidden="true" />
                会话列表
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex flex-col">
              <SheetHeader>
                <SheetTitle>会话列表</SheetTitle>
              </SheetHeader>
              <div className="mt-4 min-h-0 flex-1">
                <ConversationList
                  state={state}
                  select={(id) => {
                    minimaxChat.select(id);
                    setHistoryOpen(false);
                  }}
                />
              </div>
            </SheetContent>
          </Sheet>
        }
      />
      {state.loading && <p role="status">正在读取会话…</p>}
      {state.loadError && (
        <div role="alert" className="text-destructive flex flex-wrap items-center gap-3 text-sm">
          <p>{state.loadError}</p>
          <Button variant="outline" onClick={() => void minimaxChat.load()}>
            重试读取
          </Button>
        </div>
      )}
      {state.saveError && (
        <div role="alert" className="text-destructive flex flex-wrap items-center gap-3 text-sm">
          <p>{state.saveError} 当前内容仍保留在内存中。</p>
          <Button variant="outline" onClick={() => minimaxChat.retrySave()}>
            重试保存
          </Button>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 @min-[800px]/page:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="bg-card hidden min-h-0 rounded-xl border p-3 @min-[800px]/page:block" aria-label="会话列表">
          <ConversationList state={state} select={minimaxChat.select} />
        </aside>
        <section className="bg-card min-h-0 min-w-0 overflow-hidden rounded-xl border" aria-label="对话">
          {thread ? (
            <ChatConversation key={thread.id} thread={thread} />
          ) : (
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-4">
              <MessageSquare className="size-10" aria-hidden="true" />
              <Button disabled={!state.loaded} onClick={() => minimaxChat.create()}>
                <Plus className="size-4" aria-hidden="true" />
                新建会话
              </Button>
            </div>
          )}
        </section>
      </div>
    </PageShell>
  );
}
