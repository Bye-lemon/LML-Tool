import { Template } from "@huggingface/jinja";
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type ChatMetadata = {
  model: string;
  revision: string;
  templates: Record<string, string>;
  special_tokens: Record<string, string>;
};
export type ChatRenderInput = {
  template: string;
  messages: ChatMessage[];
  specialTokens: Record<string, string>;
  generationPrompt: boolean;
  enableThinking: boolean;
};
export const DEMO_TEMPLATE =
  "{% for message in messages %}{{ '<|im_start|>' + message['role'] + '\\n' + message['content'] + '<|im_end|>\\n' }}{% endfor %}{% if add_generation_prompt %}{{ '<|im_start|>assistant\\n' }}{% endif %}";
export function renderChat(input: ChatRenderInput): string {
  if (input.messages.length === 0 || input.messages.length > 64) throw new Error("请输入 1–64 条消息");
  if (new TextEncoder().encode(JSON.stringify(input)).length > 256 * 1024)
    throw new Error("消息与模板合计超过 256 KiB 限制");
  const output = new Template(input.template).render({
    ...input.specialTokens,
    messages: input.messages,
    add_generation_prompt: input.generationPrompt,
    enable_thinking: input.enableThinking,
  });
  if (new TextEncoder().encode(output).length > 64 * 1024) throw new Error("渲染结果超过 64 KiB，请缩短消息或模板");
  return output;
}
export function chatSegments(text: string, specialTokens: string[]) {
  const markers = [...new Set(specialTokens.filter(Boolean))].sort((a, b) => b.length - a.length);
  const escaped = markers.map((marker) => marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const expression = new RegExp(`(${[...escaped, "<\\|[^\\n<>]{1,80}\\|>"].join("|")})`, "g");
  return text
    .split(expression)
    .filter(Boolean)
    .map((value) => ({ text: value, marker: markers.includes(value) || /^<\|[^\n<>]{1,80}\|>$/.test(value) }));
}
