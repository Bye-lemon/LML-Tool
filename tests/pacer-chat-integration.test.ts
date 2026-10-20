import { afterEach, expect, it, vi } from "vitest";
import { createChatController, type chatGenerate } from "@/lib/minimax-chat";

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

function stream() {
  let receive!: Parameters<typeof chatGenerate>[2];
  let resolve!: (text: string) => void;
  let reject!: (error: Error) => void;
  const done = new Promise<string>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  const save = vi.fn().mockResolvedValue(undefined);
  const chat = createChatController({
    load: async () => ({ version: 1, threads: [] }),
    save,
    generate: (_input, _signal, callback) => {
      receive = callback;
      return done;
    },
  });
  return {
    chat,
    save,
    receive: (...args: Parameters<typeof receive>) => receive(...args),
    resolve: (text: string) => resolve(text),
    reject: (error: Error) => reject(error),
  };
}

it("coalesces rapid stream notifications while keeping snapshots and final persistence exact", async () => {
  vi.useFakeTimers();
  const { chat, save, receive, resolve } = stream();
  await chat.load();
  chat.create();
  const id = chat.snapshot().activeId!;
  const running = chat.send(id, "问题");
  const notified = vi.fn();
  const unsubscribe = chat.subscribe(notified);
  for (let i = 0; i < 100; i++) {
    receive(`正文 ${i}`);
    expect(chat.snapshot().threads[0].messages.at(-1)?.text).toBe(`正文 ${i}`);
    await vi.advanceTimersByTimeAsync(2);
  }
  expect(notified.mock.calls.length).toBeLessThan(40);
  expect(notified.mock.calls.length).toBeGreaterThan(0);
  resolve("完整正文");
  await running;
  expect(chat.snapshot().threads[0].messages.at(-1)).toMatchObject({ text: "完整正文", status: "complete" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(save.mock.calls.at(-1)?.[0].threads[0].messages.at(-1)).toMatchObject({
    text: "完整正文",
    status: "complete",
  });
  unsubscribe();
});

it("announces tool state immediately and keeps the last partial answer on failure", async () => {
  vi.useFakeTimers();
  const { chat, receive, reject } = stream();
  await chat.load();
  chat.create();
  const running = chat.send(chat.snapshot().activeId!, "问题");
  const notified = vi.fn();
  const unsubscribe = chat.subscribe(notified);
  receive("部分正文");
  notified.mockClear();
  receive("部分正文", {
    reasoning: "查询资料",
    tools: [{ id: "tool", name: "web_search", args: { query: "资料" }, status: "running" }],
  });
  expect(notified).toHaveBeenCalled();
  receive("最后收到的正文", {
    reasoning: "查询资料",
    tools: [{ id: "tool", name: "web_search", args: { query: "资料" }, status: "running" }],
  });
  reject(new Error("网络中断"));
  await running;
  expect(chat.snapshot().threads[0].messages.at(-1)).toMatchObject({
    text: "最后收到的正文",
    status: "error",
    error: "网络中断",
    tools: [{ id: "tool", status: "error" }],
  });
  const snapshot = chat.snapshot();
  await vi.advanceTimersByTimeAsync(1000);
  expect(chat.snapshot().threads[0].messages).toEqual(snapshot.threads[0].messages);
  unsubscribe();
});
