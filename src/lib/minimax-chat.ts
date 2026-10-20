import { Batcher } from "@tanstack/pacer/batcher";
import { Throttler } from "@tanstack/pacer/throttler";
import { Channel } from "@tauri-apps/api/core";
import { invokeCommand } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools-constants";
import { resolveChatModel } from "@/lib/minimax-models";

export type ChatMessage = {
  reasoning?: string;
  tools?: ChatTool[];
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  status: "complete" | "running" | "stopped" | "error";
  error?: string;
};
export type ChatTool = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "pending" | "running" | "complete" | "error";
  result?: string;
};
export type ChatVersionGroup = { variants: ChatMessage[][] };
export type ChatThread = {
  versions?: ChatVersionGroup[];
  toolsEnabled?: boolean;
  id: string;
  title: string;
  updatedAt: number;
  model: string;
  system: string;
  maxTokens: number;
  temperature: number;
  messages: ChatMessage[];
};
export type ChatArchive = { version: 1; threads: ChatThread[]; activeId?: string };
export type ChatRequest = {
  toolsEnabled?: boolean;
  messages: { role: string; content: string }[];
  model: string;
  system: string;
  maxTokens: number;
  temperature: number;
};
export type ChatState = ChatArchive & { loading: boolean; loaded: boolean; loadError: string; saveError: string };
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const desktop = () => {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中使用 MMX 对话。");
};
export const chatLoad = async () => {
  desktop();
  return invokeCommand<ChatArchive>("minimax_chat_load");
};
export const chatSave = async (value: ChatArchive) => {
  desktop();
  return invokeCommand<void>("minimax_chat_save", { value });
};
export async function chatGenerate(
  input: ChatRequest,
  signal: AbortSignal,
  receive: (text: string, details?: { reasoning: string; tools: ChatTool[] }) => void,
) {
  desktop();
  const model = await resolveChatModel(input.model);
  signal.throwIfAborted();
  const requestId = await invokeCommand<string>("minimax_chat_prepare");
  let cancellation: Promise<void> | undefined;
  const cancel = () => {
    cancellation = invokeCommand<void>("minimax_chat_cancel", { requestId });
    // Attach a rejection handler immediately; the settled result is checked below.
    void cancellation.catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  const onText = new Channel<string>();
  onText.onmessage = (text) => {
    if (!signal.aborted) {
      const details = JSON.parse(text) as { text: string; reasoning: string; tools: ChatTool[] };
      receive(details.text, details);
    }
  };
  try {
    const result = await invokeCommand<string>("minimax_chat_stream", {
      input: { ...input, model, requestId },
      onText,
    });
    await cancellation;
    return result;
  } catch (error) {
    try {
      await cancellation;
    } catch (cancelError) {
      throw new Error(`停止请求失败：${errorText(cancelError)}`);
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function parseArchive(value: ChatArchive): ChatArchive {
  if (value?.version !== 1 || !Array.isArray(value.threads) || value.threads.length > 200)
    throw new Error("会话数据格式不正确，未覆盖原文件。");
  const ids = new Set<string>();
  const threads = value.threads.map((t) => {
    if (
      !t ||
      typeof t.id !== "string" ||
      ids.has(t.id) ||
      typeof t.title !== "string" ||
      typeof t.model !== "string" ||
      typeof t.system !== "string" ||
      !Number.isFinite(t.updatedAt) ||
      !Number.isFinite(t.temperature) ||
      !Number.isInteger(t.maxTokens) ||
      (t.toolsEnabled !== undefined && typeof t.toolsEnabled !== "boolean") ||
      !Array.isArray(t.messages) ||
      t.messages.length > 1000
    )
      throw new Error("会话数据格式不正确，未覆盖原文件。");
    ids.add(t.id);
    const messageIds = new Set<string>();
    const messages = t.messages.map((m) => {
      if (
        !m ||
        typeof m.id !== "string" ||
        messageIds.has(m.id) ||
        !["user", "assistant"].includes(m.role) ||
        typeof m.text !== "string" ||
        !Number.isFinite(m.createdAt) ||
        !["complete", "running", "stopped", "error"].includes(m.status) ||
        (m.error !== undefined && typeof m.error !== "string") ||
        (m.reasoning !== undefined && typeof m.reasoning !== "string") ||
        (m.tools !== undefined &&
          (!Array.isArray(m.tools) ||
            m.tools.length > 64 ||
            !m.tools.every(
              (tool) =>
                tool &&
                typeof tool.id === "string" &&
                typeof tool.name === "string" &&
                tool.args &&
                typeof tool.args === "object" &&
                !Array.isArray(tool.args) &&
                ["pending", "running", "complete", "error"].includes(tool.status) &&
                (tool.result === undefined || typeof tool.result === "string"),
            )))
      )
        throw new Error("会话消息格式不正确，未覆盖原文件。");
      messageIds.add(m.id);
      return m.status === "running"
        ? {
            ...m,
            status: "stopped" as const,
            error: "上次生成中断，可重新生成。",
            tools: m.tools?.map((tool) =>
              tool.status === "pending" || tool.status === "running"
                ? { ...tool, status: "error" as const, result: "上次工具调用中断。" }
                : tool,
            ),
          }
        : m;
    });
    let versions: ChatVersionGroup[] | undefined;
    if (t.versions !== undefined) {
      if (!Array.isArray(t.versions)) throw new Error("会话版本格式不正确，未覆盖原文件。");
      const heads = new Set<string>();
      versions = t.versions.map((group) => {
        if (!group || !Array.isArray(group.variants) || group.variants.length < 2)
          throw new Error("会话版本格式不正确，未覆盖原文件。");
        const variants = group.variants.map((branch) => {
          const parsed = parseArchive({ version: 1, threads: [{ ...t, versions: undefined, messages: branch }] })
            .threads[0].messages;
          if (!parsed.length || heads.has(parsed[0].id)) throw new Error("会话版本格式不正确，未覆盖原文件。");
          heads.add(parsed[0].id);
          return parsed;
        });
        if (variants.some((branch) => branch[0].role !== variants[0][0].role))
          throw new Error("会话版本格式不正确，未覆盖原文件。");
        return { variants };
      });
    }
    return { ...t, messages, versions };
  });
  return {
    version: 1,
    threads,
    activeId: threads.some((t) => t.id === value.activeId) ? value.activeId : threads[0]?.id,
  };
}

/** Each variant keeps its own continuation; the visible messages are the active path. */
function forkVersion(thread: ChatThread, index: number, head: ChatMessage): ChatThread {
  const versions = [...(thread.versions ?? [])];
  const groupIndex = versions.findIndex((group) =>
    group.variants.some((branch) => branch[0].id === thread.messages[index].id),
  );
  const variants =
    groupIndex < 0
      ? [thread.messages.slice(index)]
      : versions[groupIndex].variants.map((branch) =>
          branch[0].id === thread.messages[index].id ? thread.messages.slice(index) : branch,
        );
  const group = { variants: [...variants, [head]] };
  if (groupIndex < 0) versions.push(group);
  else versions[groupIndex] = group;
  return { ...thread, versions, messages: [...thread.messages.slice(0, index), head], updatedAt: Date.now() };
}

export function createChatController(api: {
  load: () => Promise<ChatArchive>;
  save: (archive: ChatArchive) => Promise<void>;
  generate: typeof chatGenerate;
}) {
  let state: ChatState = { version: 1, threads: [], loading: false, loaded: false, loadError: "", saveError: "" };
  const listeners = new Set<() => void>();
  const runs = new Map<string, AbortController>();
  const notify = () => listeners.forEach((listener) => listener());
  const streamNotifications = new Throttler(notify, { wait: 40, leading: true, trailing: true });
  const checkpoints = new Batcher<undefined>(
    () => {
      void flush();
    },
    { wait: 450 },
  );
  let pending: ChatArchive | undefined;
  let saving = false;
  const publish = (next: ChatState, streaming = false) => {
    state = next;
    if (streaming) streamNotifications.maybeExecute();
    else {
      streamNotifications.cancel();
      notify();
    }
  };
  const archive = (): ChatArchive => ({ version: 1, threads: state.threads, activeId: state.activeId });
  async function flush() {
    if (saving || !pending) return;
    saving = true;
    while (pending) {
      const next = pending;
      pending = undefined;
      try {
        await api.save(next);
        publish({ ...state, saveError: "" });
      } catch (error) {
        publish({ ...state, saveError: `会话保存失败：${errorText(error)}` });
      }
    }
    saving = false;
  }
  function persist(immediate = false) {
    if (!state.loaded) return;
    pending = archive();
    if (immediate) {
      checkpoints.cancel();
      checkpoints.clear();
      void flush();
    } else if (!checkpoints.store.state.isPending) {
      // First-deadline checkpoints persist continuous streams without waiting for silence.
      checkpoints.addItem(undefined);
    }
  }

  function change(id: string, update: (thread: ChatThread) => ChatThread, immediate = false, streaming = false) {
    publish({ ...state, threads: state.threads.map((t) => (t.id === id ? update(t) : t)) }, streaming);
    persist(immediate);
  }
  const controller = {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    async load() {
      if (state.loading || state.loaded) return;
      publish({ ...state, loading: true, loadError: "" });
      try {
        const data = parseArchive(await api.load());
        publish({ ...state, ...data, loaded: true, loading: false });
      } catch (error) {
        publish({ ...state, loading: false, loadError: errorText(error) });
      }
    },
    create() {
      if (!state.loaded || state.threads.length >= 200) return;
      const thread: ChatThread = {
        id: crypto.randomUUID(),
        title: "新会话",
        updatedAt: Date.now(),
        model: "",
        system: "",
        maxTokens: 4096,
        temperature: 1,
        messages: [],
      };
      publish({ ...state, threads: [thread, ...state.threads], activeId: thread.id });
      persist(true);
    },
    select(id: string) {
      if (state.threads.some((t) => t.id === id)) {
        publish({ ...state, activeId: id });
        persist();
      }
    },
    settings(
      id: string,
      settings: Pick<ChatThread, "model" | "system" | "maxTokens" | "temperature" | "toolsEnabled">,
    ) {
      if (!runs.has(id)) change(id, (t) => ({ ...t, ...settings }), true);
    },
    retrySave() {
      persist(true);
    },
    running(id: string) {
      return runs.has(id);
    },
    stop(id: string) {
      runs.get(id)?.abort();
      streamNotifications.flush();
    },
    async send(id: string, text: string) {
      if (!text.trim() || runs.has(id) || !state.loaded) return;
      const thread = state.threads.find((t) => t.id === id);
      if (!thread || thread.messages.length >= 998) return;
      const user: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        text,
        createdAt: Date.now(),
        status: "complete",
      };
      change(id, (t) => ({
        ...t,
        title: t.messages.length ? t.title : Array.from(text.trim()).slice(0, 30).join(""),
        messages: [...t.messages, user],
        updatedAt: Date.now(),
      }));
      await run(id);
    },
    edit(id: string, messageId: string, text: string) {
      if (!state.loaded || runs.has(id) || !text.trim() || text.length > 100000) return false;
      const source = state.threads.find((thread) => thread.id === id);
      const index = source?.messages.findIndex((message) => message.id === messageId && message.role === "user") ?? -1;
      if (!source || index < 0 || index >= 998) return false;
      change(id, () => ({
        ...forkVersion(source, index, {
          ...source.messages[index],
          id: crypto.randomUUID(),
          text,
          createdAt: Date.now(),
        }),
        title: index === 0 ? Array.from(text.trim()).slice(0, 30).join("") : source.title,
      }));
      persist(true);
      void run(id);
      return true;
    },
    async reload(id: string, parentId: string | null) {
      if (runs.has(id)) return;
      const thread = state.threads.find((t) => t.id === id);
      if (!thread) return;
      const index = thread.messages.findIndex((m) => m.id === parentId && m.role === "user");
      // Only regenerate the latest answer, so existing later turns are never silently discarded.
      if (index < 0 || thread.messages.slice(index + 1).some((m) => m.role === "user")) return;
      const previous = thread.messages[index + 1];
      const nextId = crypto.randomUUID();
      if (previous?.role === "assistant") {
        const head: ChatMessage = { id: nextId, role: "assistant", text: "", createdAt: Date.now(), status: "running" };
        change(id, (t) => ({ ...forkVersion(t, index + 1, head), messages: t.messages.slice(0, index + 1) }));
      } else change(id, (t) => ({ ...t, messages: t.messages.slice(0, index + 1) }));
      await run(id, nextId);
    },
    switchVersion(id: string, messageId: string, target: number) {
      if (!state.loaded || runs.has(id) || !Number.isInteger(target)) return false;
      const thread = state.threads.find((t) => t.id === id);
      const index = thread?.messages.findIndex((m) => m.id === messageId) ?? -1;
      if (!thread || index < 0) return false;
      const groupIndex =
        thread.versions?.findIndex((group) => group.variants.some((branch) => branch[0].id === messageId)) ?? -1;
      const group = thread.versions?.[groupIndex];
      if (!group || target < 0 || target >= group.variants.length || group.variants[target][0].id === messageId)
        return false;
      const variants = group.variants.map((branch) =>
        branch[0].id === messageId ? thread.messages.slice(index) : branch,
      );
      const messages = [...thread.messages.slice(0, index), ...variants[target]];
      change(
        id,
        (t) => ({
          ...t,
          messages,
          title: index === 0 ? Array.from(messages[0].text.trim()).slice(0, 30).join("") : t.title,
          versions: t.versions!.map((value, i) => (i === groupIndex ? { variants } : value)),
          updatedAt: Date.now(),
        }),
        true,
      );
      return true;
    },
  };
  async function run(id: string, messageId = crypto.randomUUID()) {
    const thread = state.threads.find((t) => t.id === id);
    if (!thread) return;
    const abort = new AbortController();
    runs.set(id, abort);
    const input: ChatRequest = {
      toolsEnabled: thread.toolsEnabled ?? false,
      model: thread.model,
      system: thread.system,
      maxTokens: thread.maxTokens,
      temperature: thread.temperature,
      messages: thread.messages
        .filter((m) => m.role === "user" || (m.status === "complete" && m.text))
        .map((m) => ({ role: m.role, content: m.text })),
    };
    const assistant: ChatMessage = {
      id: messageId,
      role: "assistant",
      text: "",
      createdAt: Date.now(),
      status: "running",
    };
    const update = (patch: Partial<ChatMessage>, streaming = false) =>
      change(
        id,
        (t) => ({
          ...t,
          updatedAt: Date.now(),
          messages: t.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
        }),
        false,
        streaming,
      );
    change(id, (t) => ({ ...t, messages: [...t.messages, assistant] }));
    try {
      const answer = await api.generate(input, abort.signal, (text, details) => {
        if (abort.signal.aborted) return;
        const previous = state.threads.find((t) => t.id === id)?.messages.find((m) => m.id === messageId);
        const toolsChanged = details && JSON.stringify(previous?.tools ?? []) !== JSON.stringify(details.tools);
        update({ text, ...(details ? { reasoning: details.reasoning, tools: details.tools } : {}) }, !toolsChanged);
      });
      update(abort.signal.aborted ? { status: "stopped", error: "已停止生成" } : { text: answer, status: "complete" });
    } catch (error) {
      const stopped = abort.signal.aborted && !errorText(error).startsWith("停止请求失败");
      const current = state.threads.find((t) => t.id === id)?.messages.find((m) => m.id === messageId);
      update({
        status: stopped ? "stopped" : "error",
        error: stopped ? "已停止生成" : errorText(error),
        tools: current?.tools?.map((tool) =>
          tool.status === "pending" || tool.status === "running"
            ? { ...tool, status: "error", result: "本次工具调用已中断。" }
            : tool,
        ),
      });
    } finally {
      runs.delete(id);
      publish({ ...state });
      persist(true);
    }
  }
  return controller;
}
export const minimaxChat = createChatController({ load: chatLoad, save: chatSave, generate: chatGenerate });
