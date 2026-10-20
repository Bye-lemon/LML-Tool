import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatMessageView } from "@/pages/minimax/ChatMessage";
import { ChatVoiceProvider } from "@/pages/minimax/ChatVoice";
import type { ChatMessage } from "@/lib/minimax-chat";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const message: ChatMessage = { id: "m1", role: "assistant", text: "正文", createdAt: 1, status: "complete" };
const show = (value: ChatMessage, reload?: () => void) =>
  render(
    <ChatVoiceProvider>
      <ChatMessageView message={value} onReload={reload} />
    </ChatVoiceProvider>,
  );

it("renders GFM tables and copies code without Markdown fences", async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  show({ ...message, text: "| 名称 | 值 |\n| --- | --- |\n| A | 1 |\n\n```ts\nconst value = 1;\n```" });
  expect(screen.getByRole("table")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "复制代码" }));
  expect(write).toHaveBeenCalledWith("const value = 1;\n");
  await screen.findByText("已复制");
});

it("keeps model HTML inert and removes unsafe Markdown link protocols", () => {
  const { container } = show({
    ...message,
    text: "<script>alert(1)</script>\n\n[链接](javascript:alert)\n\n**仍可阅读**",
  });
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(screen.getByText("仍可阅读")).toBeInTheDocument();
});

it("requires explicit Markdown links and converges after streaming an unfinished code fence", () => {
  const { container, rerender } = show({
    ...message,
    status: "running",
    text: "https://example.com\n\n```ts\nconst value =",
  });
  expect(container.querySelector("a")).toBeNull();
  rerender(
    <ChatVoiceProvider>
      <ChatMessageView message={{ ...message, text: "[官网](https://example.com)\n\n```ts\nconst value = 1;\n```" }} />
    </ChatVoiceProvider>,
  );
  expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  expect(container.querySelector("pre code")?.textContent).toBe("const value = 1;");
  expect(container.querySelector("pre pre")).toBeNull();
});

it("exposes pending, failed and interrupted tools without treating missing results as running", () => {
  const { rerender } = show({
    ...message,
    status: "running",
    tools: [
      { id: "t1", name: "web_search", args: { query: "查询" }, status: "pending" },
      { id: "t2", name: "subscription_status", args: {}, status: "error", result: "服务不可用" },
    ],
  });
  expect(screen.getByRole("button", { name: "联网搜索 · 等待调用" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "查询订阅状态 · 失败" }));
  expect(screen.getByText("服务不可用")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^播报$/ })).not.toBeInTheDocument();
  rerender(
    <ChatVoiceProvider>
      <ChatMessageView
        message={{
          ...message,
          status: "stopped",
          tools: [{ id: "t1", name: "web_search", args: {}, status: "running" }],
        }}
      />
    </ChatVoiceProvider>,
  );
  expect(screen.getByRole("button", { name: "联网搜索 · 已中断" })).toBeInTheDocument();
});

it("shows failed partial text, copy failures and the latest-answer retry action", async () => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
  });
  const reload = vi.fn();
  show({ ...message, status: "error", error: "请求失败" }, reload);
  expect(screen.getByRole("alert")).toHaveTextContent("请求失败");
  expect(screen.getByText("正文")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^复制$/ }));
  await screen.findByText("复制失败");
  fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
  expect(reload).toHaveBeenCalledOnce();
});
