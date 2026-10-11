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
