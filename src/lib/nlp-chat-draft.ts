import type { ChatMessage, ChatMetadata } from "./nlp-chat-render";

export const CHAT_EXAMPLES: { label: string; messages: ChatMessage[] }[] = [
  {
    label: "简短问答",
    messages: [
      { role: "system", content: "你是一个简洁、准确的助手。" },
      { role: "user", content: "用一句话解释什么是 Tokenizer。" },
    ],
  },
  {
    label: "多轮追问",
    messages: [
      { role: "system", content: "用中文解释概念，并提供简短示例。" },
      { role: "user", content: "什么是 Unicode 规范化？" },
      { role: "assistant", content: "它将等价的 Unicode 表示转换为一致形式，例如组合字符 é 与 e 加重音标记。" },
      { role: "user", content: "NFC 和 NFKC 又有什么区别？" },
    ],
  },
  {
    label: "Few-shot 分类",
    messages: [
      { role: "system", content: "判断评价情绪，只输出 正面、负面 或 中性。" },
      { role: "user", content: "物流很快，包装完好。" },
      { role: "assistant", content: "正面" },
      { role: "user", content: "用了一天就坏了。" },
      { role: "assistant", content: "负面" },
      { role: "user", content: "产品今天送到了。" },
    ],
  },
];

/** Reject unsupported fields rather than silently changing the meaning of a conversation. */
export function parseChatMessages(raw: string): ChatMessage[] {
  if (new TextEncoder().encode(raw).length > 256 * 1024) throw new Error("JSON 文件上限为 256 KiB");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("JSON 格式无效，请检查引号、逗号与括号");
  }
  if (parsed && !Array.isArray(parsed) && typeof parsed === "object") {
    const root = parsed as Record<string, unknown>;
    if (Object.keys(root).some((key) => key !== "messages"))
      throw new Error("外层对象仅支持 messages 字段；请移除其他请求参数后导入");
    parsed = root.messages;
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 64)
    throw new Error("请输入包含 1–64 条消息的数组，或 { messages: [...] }");
  const messages = parsed.map((value: unknown, index): ChatMessage => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`消息 ${index + 1} 必须为对象`);
    const item = value as Record<string, unknown>;
    if (Object.keys(item).some((key) => key !== "role" && key !== "content"))
      throw new Error(`消息 ${index + 1} 包含不支持的字段；当前仅支持 role、content 文本消息`);
    if (item.role !== "system" && item.role !== "user" && item.role !== "assistant")
      throw new Error(`消息 ${index + 1} 的 role 必须是 system、user 或 assistant`);
    if (typeof item.content !== "string") throw new Error(`消息 ${index + 1} 的 content 必须是文本，不支持多模态数组`);
    return { role: item.role, content: item.content };
  });
  if (new TextEncoder().encode(JSON.stringify(messages)).length > 128 * 1024) throw new Error("消息内容上限为 128 KiB");
  return messages;
}

export type ChatDraft = {
  messages: ChatMessage[];
  model: string;
  source: string;
  mode: string;
  variant: string;
  generationPrompt: boolean;
  enableThinking: boolean;
  contextLimit: number;
  outputReserve: number;
  metadata: ChatMetadata | null;
};
let draft: ChatDraft | null = null;
export function readChatDraft(): ChatDraft | null {
  return draft;
}
export function saveChatDraft(value: ChatDraft) {
  draft = value;
}
export function clearChatDraft() {
  draft = null;
}

export function chatBudget(total: number, contextLimit: number, outputReserve: number) {
  const used = total + outputReserve;
  return {
    used,
    remaining: contextLimit - used,
    percentage: contextLimit > 0 ? Math.min(100, (used / contextLimit) * 100) : 100,
  };
}
