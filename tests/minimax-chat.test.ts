import { expect, it, vi } from "vitest";
import { createChatController, type ChatArchive, type ChatRequest } from "@/lib/minimax-chat";

const empty = (): ChatArchive => ({ version: 1, threads: [] });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
it("edits an earlier user message in place and regenerates without later turns", async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const generate = vi.fn().mockResolvedValue("回答");
  const chat = createChatController({ load: async () => empty(), save, generate });
  await chat.load();
  chat.create();
  const originalId = chat.snapshot().activeId!;
  await chat.send(originalId, "原问题");
  await chat.send(originalId, "后续问题");
  const original = structuredClone(chat.snapshot().threads[0]);
  expect(chat.edit(originalId, original.messages[0].id, "修改后的问题")).toBe(true);
  const branchId = chat.snapshot().activeId!;
  expect(branchId).toBe(originalId);
  expect(chat.snapshot().threads).toHaveLength(1);
  await vi.waitFor(() => expect(chat.running(branchId)).toBe(false));
  expect(chat.snapshot().threads[0].versions![0].variants[0]).toEqual(original.messages);
  expect(generate.mock.calls.at(-1)![0].messages).toEqual([{ role: "user", content: "修改后的问题" }]);
  expect(chat.snapshot().threads.find((t) => t.id === branchId)?.messages).toHaveLength(2);
  expect(chat.edit(originalId, original.messages[1].id, "不能编辑回答")).toBe(false);
  expect(chat.edit(originalId, original.messages[0].id, " ")).toBe(false);
});
it("blocks editing an active run and allows in-place edits at the conversation limit", async () => {
  const done = deferred<string>();
  const chat = createChatController({
    load: async () => empty(),
    save: async () => undefined,
    generate: () => done.promise,
  });
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  const pending = chat.send(id, "问题");
  const messageId = chat.snapshot().threads[0].messages[0].id;
  expect(chat.edit(id, messageId, "修改")).toBe(false);
  done.resolve("回答");
  await pending;
  for (let i = 1; i < 200; i++) chat.create();
  expect(chat.edit(id, messageId, "修改")).toBe(true);
  await vi.waitFor(() => expect(chat.running(id)).toBe(false));
  expect(chat.snapshot().threads).toHaveLength(200);
});
it("keeps four edited versions, their continuations and selections after reloading", async () => {
  let stored: ChatArchive = empty();
  const generate = vi.fn(async (input: ChatRequest) => `回答：${input.messages.at(-1)!.content}`);
  const api = {
    load: async () => structuredClone(stored),
    save: async (archive: ChatArchive) => {
      stored = structuredClone(archive);
    },
    generate,
  };
  const chat = createChatController(api);
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  await chat.send(id, "版本1");
  await chat.send(id, "版本1的后续");
  const original = structuredClone(chat.snapshot().threads[0].messages);
  for (let i = 2; i <= 4; i++) {
    const head = chat.snapshot().threads[0].messages[0].id;
    expect(chat.edit(id, head, `版本${i}`)).toBe(true);
    await vi.waitFor(() => expect(chat.running(id)).toBe(false));
    await chat.send(id, `版本${i}的后续`);
  }
  expect(chat.snapshot().threads).toHaveLength(1);
  expect(chat.snapshot().threads[0].versions![0].variants).toHaveLength(4);
  const latestHead = chat.snapshot().threads[0].messages[0].id;
  expect(chat.switchVersion(id, latestHead, 0)).toBe(true);
  expect(chat.snapshot().threads[0].messages).toEqual(original);
  expect(chat.switchVersion(id, original[0].id, 1)).toBe(true);
  expect(chat.snapshot().threads[0].messages.map((m) => m.text)).toEqual([
    "版本2",
    "回答：版本2",
    "版本2的后续",
    "回答：版本2的后续",
  ]);
  await chat.send(id, "沿版本2继续");
  expect(generate.mock.calls.at(-1)![0].messages.map((m) => m.content)).toEqual([
    "版本2",
    "回答：版本2",
    "版本2的后续",
    "回答：版本2的后续",
    "沿版本2继续",
  ]);
  await vi.waitFor(() => expect(stored.threads[0].messages).toHaveLength(6));
  const restored = createChatController(api);
  await restored.load();
  expect(restored.snapshot().loadError).toBe("");
  const secondHead = restored.snapshot().threads[0].messages[0].id;
  expect(restored.switchVersion(id, secondHead, 3)).toBe(true);
  expect(restored.snapshot().threads[0].messages[2].text).toBe("版本4的后续");
  expect(restored.switchVersion(id, latestHead, 1)).toBe(true);
  expect(restored.snapshot().threads[0].messages.at(-2)!.text).toBe("沿版本2继续");
  expect(restored.switchVersion(id, secondHead, -1)).toBe(false);
  expect(restored.switchVersion(id, secondHead, 99)).toBe(false);
});
it("preserves regenerated replies and nested message branches without generating on switch", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce("初始回答")
    .mockResolvedValueOnce("重试回答")
    .mockResolvedValue("后续回答");
  const chat = createChatController({ load: async () => empty(), save: async () => undefined, generate });
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  await chat.send(id, "问题");
  const userId = chat.snapshot().threads[0].messages[0].id;
  const firstReply = chat.snapshot().threads[0].messages[1].id;
  await chat.reload(id, userId);
  const secondReply = chat.snapshot().threads[0].messages[1].id;
  await chat.send(id, "第二轮");
  const secondTurn = chat.snapshot().threads[0].messages[2].id;
  expect(chat.edit(id, secondTurn, "修改第二轮")).toBe(true);
  await vi.waitFor(() => expect(chat.running(id)).toBe(false));
  const editedTurn = chat.snapshot().threads[0].messages[2].id;
  const calls = generate.mock.calls.length;
  expect(chat.switchVersion(id, secondReply, 0)).toBe(true);
  expect(chat.snapshot().threads[0].messages.map((m) => m.text)).toEqual(["问题", "初始回答"]);
  expect(chat.switchVersion(id, firstReply, 1)).toBe(true);
  expect(chat.snapshot().threads[0].messages[2].text).toBe("修改第二轮");
  expect(chat.switchVersion(id, editedTurn, 0)).toBe(true);
  expect(chat.snapshot().threads[0].messages[2].text).toBe("第二轮");
  expect(chat.switchVersion(id, secondTurn, 1)).toBe(true);
  expect(generate).toHaveBeenCalledTimes(calls);
});
it("blocks version switches during generation and restores stopped versions after reload", async () => {
  const done = deferred<string>();
  const generate = vi
    .fn()
    .mockResolvedValueOnce("初始回答")
    .mockImplementationOnce(() => done.promise);
  let stored: ChatArchive = empty();
  const api = {
    load: async () => stored,
    save: async (archive: ChatArchive) => {
      stored = structuredClone(archive);
    },
    generate,
  };
  const chat = createChatController(api);
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  await chat.send(id, "问题");
  const userId = chat.snapshot().threads[0].messages[0].id;
  expect(chat.edit(id, userId, "修改问题")).toBe(true);
  const nextId = chat.snapshot().threads[0].messages[0].id;
  expect(chat.switchVersion(id, nextId, 0)).toBe(false);
  chat.stop(id);
  done.resolve("中断");
  await vi.waitFor(() => expect(chat.running(id)).toBe(false));
  expect(chat.switchVersion(id, nextId, 0)).toBe(true);
  await vi.waitFor(() => expect(stored.threads[0].messages[0].id).toBe(userId));
  const restored = createChatController(api);
  await restored.load();
  expect(restored.switchVersion(id, userId, 1)).toBe(true);
  expect(restored.snapshot().threads[0].messages[1].status).toBe("stopped");
});
it("keeps streamed answers attached to their original thread across switching and unsubscribe", async () => {
  const done = deferred<string>();
  let receive!: (text: string) => void;
  const save = vi.fn().mockResolvedValue(undefined);
  const generate = vi.fn((_input: ChatRequest, _signal: AbortSignal, callback: (text: string) => void) => {
    receive = callback;
    return done.promise;
  });
  const chat = createChatController({ load: async () => empty(), save, generate });
  await chat.load();
  chat.create();
  const first = chat.snapshot().activeId!;
  const unsubscribe = chat.subscribe(() => undefined);
  const running = chat.send(first, "第一条消息");
  receive("部分回答");
  unsubscribe();
  chat.create();
  const second = chat.snapshot().activeId!;
  receive("完整流式回答");
  done.resolve("最终回答");
  await running;
  expect(chat.snapshot().activeId).toBe(second);
  expect(
    chat
      .snapshot()
      .threads.find((t) => t.id === first)
      ?.messages.at(-1),
  ).toMatchObject({ text: "最终回答", status: "complete" });
  expect(chat.snapshot().threads.find((t) => t.id === second)?.messages).toEqual([]);
  expect(save).toHaveBeenCalled();
});
it("preserves partial content on cancel and ignores late stream data", async () => {
  const done = deferred<string>();
  let receive!: (text: string) => void;
  let signal!: AbortSignal;
  const chat = createChatController({
    load: async () => empty(),
    save: async () => undefined,
    generate: (_input, nextSignal, callback) => {
      signal = nextSignal;
      receive = callback;
      return done.promise;
    },
  });
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  const running = chat.send(id, "hello");
  receive("已收到内容");
  chat.stop(id);
  expect(signal.aborted).toBe(true);
  expect(chat.running(id)).toBe(true);
  receive("迟到的内容");
  done.reject(new Error("取消"));
  await running;
  expect(chat.running(id)).toBe(false);
  expect(chat.snapshot().threads[0].messages.at(-1)).toMatchObject({ text: "已收到内容", status: "stopped" });
});
it("does not auto retry errors and regenerates only the last turn with existing context", async () => {
  const generate = vi
    .fn()
    .mockRejectedValueOnce(new Error("额度不足"))
    .mockResolvedValueOnce("恢复回答")
    .mockResolvedValue("下一轮");
  const chat = createChatController({ load: async () => empty(), save: async () => undefined, generate });
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  await chat.send(id, "问题");
  const userId = chat.snapshot().threads[0].messages[0].id;
  expect(generate).toHaveBeenCalledTimes(1);
  expect(chat.snapshot().threads[0].messages.at(-1)).toMatchObject({ status: "error", error: "额度不足" });
  await chat.reload(id, userId);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls[1][0].messages).toEqual([{ role: "user", content: "问题" }]);
  await chat.send(id, "下一轮问题");
  await chat.reload(id, userId);
  expect(generate).toHaveBeenCalledTimes(3);
  expect(generate.mock.calls[2][0].messages).toEqual([
    { role: "user", content: "问题" },
    { role: "assistant", content: "恢复回答" },
    { role: "user", content: "下一轮问题" },
  ]);
});
it("blocks writes after corrupt history and restores interrupted messages after restart", async () => {
  const save = vi.fn();
  const load = vi.fn().mockResolvedValue({ version: 99, threads: [] });
  const chat = createChatController({ load, save, generate: vi.fn() });
  await chat.load();
  chat.create();
  chat.retrySave();
  expect(chat.snapshot().loadError).toContain("未覆盖原文件");
  expect(save).not.toHaveBeenCalled();
  load.mockResolvedValue({
    version: 1,
    activeId: "thread",
    threads: [
      {
        id: "thread",
        title: "已保存会话",
        model: "MiniMax-M3",
        system: "",
        temperature: 1,
        maxTokens: 4096,
        updatedAt: 1,
        messages: [{ id: "answer", role: "assistant", text: "中断内容", status: "running", createdAt: 1 }],
      },
    ],
  });
  await chat.load();
  expect(chat.snapshot().threads[0].messages[0]).toMatchObject({ text: "中断内容", status: "stopped" });
});
it("serializes saves so a slow older write cannot replace a newer conversation", async () => {
  const first = deferred<void>();
  const save = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(undefined);
  const chat = createChatController({ load: async () => empty(), save, generate: vi.fn() });
  await chat.load();
  chat.create();
  chat.create();
  expect(save).toHaveBeenCalledTimes(1);
  first.resolve();
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0].threads).toHaveLength(2);
});

it("checkpoints partial replies during a continuous stream and reports retryable save failure", async () => {
  vi.useFakeTimers();
  const done = deferred<string>();
  let receive!: (text: string) => void;
  const save = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("磁盘写入失败"))
    .mockResolvedValue(undefined);
  const chat = createChatController({
    load: async () => empty(),
    save,
    generate: (_input, _signal, callback) => {
      receive = callback;
      return done.promise;
    },
  });
  try {
    await chat.load();
    chat.create();
    await Promise.resolve();
    const run = chat.send(chat.snapshot().activeId!, "问题");
    for (let i = 0; i < 6; i++) {
      receive(`片段 ${i}`);
      await vi.advanceTimersByTimeAsync(150);
    }
    expect(save.mock.calls.some((call) => call[0].threads[0].messages.at(-1)?.text.startsWith("片段"))).toBe(true);
    done.resolve("最终回答");
    await run;
    await Promise.resolve();
    chat.retrySave();
    await Promise.resolve();
    expect(save.mock.calls.at(-1)?.[0].threads[0].messages.at(-1)?.text).toBe("最终回答");
  } finally {
    vi.useRealTimers();
  }
});
