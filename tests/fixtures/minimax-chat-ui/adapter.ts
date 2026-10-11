import { createChatController, type ChatArchive, type ChatThread } from "../../../src/lib/minimax-chat";
export type { ChatState, ChatThread, ChatMessage } from "../../../src/lib/minimax-chat";
const state = new URLSearchParams(location.search).get("state") ?? "idle";
const thread: ChatThread = {
  id: "review-thread",
  title: "讨论发布计划",
  model: "MiniMax-M3",
  system: "",
  maxTokens: 4096,
  temperature: 1,
  updatedAt: Date.now(),
  messages:
    state === "idle" || state === "running"
      ? []
      : [
          {
            id: "user",
            role: "user",
            text: "帮我整理发布前需要核对的事项。",
            createdAt: Date.now(),
            status: "complete",
          },
          {
            id: "answer",
            role: "assistant",
            text:
              state === "error"
                ? "已开始整理发布清单。"
                : "## 发布前核对\n\n先确认三个方面：\n\n1. **功能行为**：关键流程与失败恢复。\n2. **界面体验**：键盘操作、窄窗口与主题。\n3. **交付文件**：版本、安装与回滚路径。\n\n可以先运行检查：\n\n```powershell\nnpm run typecheck\nnpm run build\n```\n\n检查通过后，再进行真实窗口验收。",
            createdAt: Date.now(),
            status: state === "error" ? "error" : "complete",
            ...(state === "rich"
              ? {
                  reasoning: "先核对当前资料，再整理发布步骤。",
                  tools: [
                    {
                      id: "search-review",
                      name: "web_search",
                      args: { query: "MiniMax 发布文档" },
                      status: "complete" as const,
                      result: "已获取官方文档资料。",
                    },
                  ],
                }
              : {}),
            ...(state === "error" ? { error: "请求超时，服务端可能仍在生成。" } : {}),
          },
        ],
};
const initial: ChatArchive = {
  version: 1,
  activeId: thread.id,
  threads: [thread, { ...thread, id: "other", title: "另一段会话", messages: [], updatedAt: Date.now() - 3600000 }],
};
export const minimaxChat = createChatController({
  load: async () => initial,
  save: async () => undefined,
  generate: async (_input, signal, receive) => {
    let text = "";
    for (let i = 0; i < 25; i++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (signal.aborted) throw new Error("停止");
      text += "正在整理发布核对事项。";
      receive(text);
    }
    return text;
  },
});
if (state === "running") void minimaxChat.load().then(() => minimaxChat.send(thread.id, "整理发布前检查事项。"));
