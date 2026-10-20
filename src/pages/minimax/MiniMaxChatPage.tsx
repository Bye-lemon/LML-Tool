import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { History, MessageSquare, Plus, RefreshCw, Send, Settings2, Square } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { minimaxModelsQuery } from "@/lib/minimax-models";
import { queryClient } from "@/lib/query-client";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import { minimaxChat, type ChatState, type ChatThread } from "@/lib/minimax-chat";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import "./minimax-chat.css";
import { ChatVoiceProvider, ChatVoiceInput, ChatVoiceSettings, useChatVoice } from "./ChatVoice";
import { ChatMessageView } from "./ChatMessage";

function ChatConversation({ thread }: { thread: ChatThread }) {
  return (
    <ChatVoiceProvider>
      <MessageScrollerProvider autoScroll defaultScrollPosition="end">
        <ChatConversationBody thread={thread} />
      </MessageScrollerProvider>
    </ChatVoiceProvider>
  );
}
function ChatConversationBody({ thread }: { thread: ChatThread }) {
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [editError, setEditError] = useState("");
  const draftRef = useRef("");
  const composing = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const pendingScroll = useRef(false);
  const { scrollToEnd } = useMessageScroller();
  const reduced = useWindowsReducedMotion();
  const running = thread.messages.some((message) => message.status === "running");
  const limited = thread.messages.length >= 998;
  const canSend = !editing && !running && !voiceBusy && !limited && !!draft.trim();
  useLayoutEffect(() => {
    if (pendingScroll.current) {
      pendingScroll.current = false;
      scrollToEnd({ behavior: "instant" });
    }
  }, [thread.messages.length, scrollToEnd]);
  const writeDraft = (text: string) => {
    draftRef.current = text;
    setDraft(text);
  };
  useEffect(() => {
    const input = textarea.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [draft]);
  const send = () => {
    if (!canSend || minimaxChat.running(thread.id)) return;
    const text = draftRef.current;
    pendingScroll.current = true;
    writeDraft("");
    void minimaxChat.send(thread.id, text);
    textarea.current?.focus();
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-medium">{thread.title}</h2>
          <p className="text-muted-foreground font-mono text-xs break-all">{thread.model || "自动选择账号模型"}</p>
        </div>
        <ChatSettings thread={thread} disabled={running} />
      </div>
      <MessageScroller className="flex-1">
        <MessageScrollerViewport aria-label="对话消息" className="px-4 py-5">
          <MessageScrollerContent className="mx-auto min-h-full max-w-3xl gap-7" spacerClassName="hidden">
            {!thread.messages.length && (
              <div className="text-muted-foreground flex flex-1 items-center justify-center py-4">
                <p>输入消息开始对话</p>
              </div>
            )}
            {thread.messages.map((message, index) => {
              const versions = thread.versions?.find((group) =>
                group.variants.some((branch) => branch[0].id === message.id),
              );
              return (
                <MessageScrollerItem key={message.id} messageId={message.id}>
                  <ChatMessageView
                    message={message}
                    version={
                      versions
                        ? {
                            current: versions.variants.findIndex((branch) => branch[0].id === message.id),
                            total: versions.variants.length,
                            disabled: running || voiceBusy || !!editing,
                            onSwitch: (target) => {
                              minimaxChat.switchVersion(thread.id, message.id, target);
                            },
                          }
                        : undefined
                    }
                    onEdit={
                      message.role === "user" && !running && !voiceBusy
                        ? () => {
                            setEditing({ id: message.id, text: message.text });
                            setEditError("");
                          }
                        : undefined
                    }
                    editor={
                      editing?.id === message.id
                        ? {
                            text: editing.text,
                            error: editError,
                            onChange: (text) => setEditing({ id: message.id, text }),
                            onCancel: () => {
                              setEditing(null);
                              setEditError("");
                            },
                            onSubmit: () => {
                              if (minimaxChat.edit(thread.id, message.id, editing.text)) {
                                setEditing(null);
                                setEditError("");
                              } else setEditError("无法重新生成，请检查任务状态后重试。");
                            },
                          }
                        : undefined
                    }
                    onReload={
                      message.role === "assistant" &&
                      index === thread.messages.length - 1 &&
                      !running &&
                      !voiceBusy &&
                      !editing
                        ? () => {
                            const parent = thread.messages
                              .slice(0, index)
                              .reverse()
                              .find((m) => m.role === "user");
                            if (parent) void minimaxChat.reload(thread.id, parent.id);
                          }
                        : undefined
                    }
                  />
                </MessageScrollerItem>
              );
            })}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton type="button" behavior={reduced ? "instant" : "smooth"} />
      </MessageScroller>
      <div className="shrink-0 border-t p-3">
        <form
          aria-label="发送消息"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
          className="bg-background focus-within:border-primary mx-auto max-w-3xl rounded-lg border p-2"
        >
          {limited && (
            <p role="status" className="text-muted-foreground mb-1 text-sm">
              当前会话达到消息上限，请新建会话。
            </p>
          )}
          <div className="flex items-end gap-2">
            <Textarea
              ref={textarea}
              aria-label="消息"
              maxLength={100000}
              rows={1}
              value={draft}
              onChange={(event) => writeDraft(event.target.value)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !composing.current &&
                  !event.nativeEvent.isComposing &&
                  event.keyCode !== 229
                ) {
                  event.preventDefault();
                  send();
                }
              }}
              placeholder="输入消息，Enter 发送，Shift+Enter 换行"
              className="max-h-40 min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-2 shadow-none focus-visible:ring-0"
            />
            <div className="flex shrink-0 items-center gap-1">
              <ChatVoiceInput
                disabled={!!editing || running || limited}
                onBusyChange={setVoiceBusy}
                readDraft={() => draftRef.current}
                writeDraft={writeDraft}
              />
              {running ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-9"
                  tooltip="停止生成"
                  onClick={() => minimaxChat.stop(thread.id)}
                >
                  <Square className="size-4" aria-hidden="true" />
                </Button>
              ) : (
                <Button type="submit" size="icon" className="size-9" tooltip="发送" disabled={!canSend}>
                  <Send className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function ChatSettings({ thread, disabled }: { thread: ChatThread; disabled: boolean }) {
  const voice = useChatVoice();
  const [speech, setSpeech] = useState({ voice: voice.voice, speed: voice.speed });
  const [open, setOpen] = useState(false);
  const models = useQuery({ ...minimaxModelsQuery, enabled: open }, queryClient);
  const [settings, setSettings] = useState({
    model: thread.model,
    system: thread.system,
    maxTokens: thread.maxTokens,
    temperature: thread.temperature,
    toolsEnabled: thread.toolsEnabled ?? false,
  });
  const valid =
    !models.isFetching &&
    !models.isError &&
    !!models.data?.models.length &&
    (!settings.model || models.data.models.includes(settings.model)) &&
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
          <div className="space-y-2">
            <label htmlFor="mmx-chat-model">对话模型</label>
            <div className="flex items-center gap-2">
              <NativeSelect
                id="mmx-chat-model"
                className="flex-1"
                value={settings.model}
                disabled={models.isFetching || !models.data?.models.length}
                onChange={(e) => setSettings({ ...settings, model: e.target.value })}
              >
                <NativeSelectOption value="">
                  {models.isFetching
                    ? "正在获取账号模型…"
                    : `自动${models.data?.defaultModel ? ` · ${models.data.defaultModel}` : "选择账号模型"}`}
                </NativeSelectOption>
                {settings.model && !models.data?.models.includes(settings.model) && (
                  <NativeSelectOption value={settings.model} disabled>
                    {settings.model}（待验证或已不可用）
                  </NativeSelectOption>
                )}
                {models.data?.models.map((model) => (
                  <NativeSelectOption key={model} value={model}>
                    {model}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button
                variant="outline"
                size="icon"
                aria-label="刷新账号模型"
                title="刷新账号模型"
                disabled={models.isFetching}
                onClick={() => void models.refetch()}
              >
                <RefreshCw className={`size-4 ${models.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
              </Button>
            </div>
            {models.isError && (
              <p role="alert" className="text-destructive text-sm">
                {models.error.message}
              </p>
            )}
            {models.isSuccess && !models.data.models.length && (
              <p role="alert" className="text-destructive text-sm">
                当前账号未返回可用模型，请检查订阅或登录状态。
              </p>
            )}
            {models.isSuccess && settings.model && !models.data.models.includes(settings.model) && (
              <p role="alert" className="text-destructive text-sm">
                已保存的模型不在当前账号列表中，请重新选择。
              </p>
            )}
          </div>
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
            <Checkbox
              checked={settings.toolsEnabled}
              onCheckedChange={(checked) => setSettings({ ...settings, toolsEnabled: checked === true })}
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
          {(!Number.isInteger(settings.maxTokens) ||
            settings.maxTokens < 1 ||
            settings.maxTokens > 32768 ||
            settings.temperature <= 0 ||
            settings.temperature > 1) && (
            <p role="alert" className="text-destructive text-sm">
              最大输出为 1–32768；温度大于 0 且不超过 1。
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
    <PageShell className="flex h-[calc(100dvh-4rem)] min-h-0 flex-col gap-3">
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
