import { describe, expect, it } from "vitest";
import { chatSegments, DEMO_TEMPLATE, renderChat, type ChatRenderInput } from "@/lib/nlp-chat-render";
const input: ChatRenderInput = {
  template: DEMO_TEMPLATE,
  messages: [{ role: "user", content: "你好 👋" }],
  specialTokens: {},
  generationPrompt: true,
  enableThinking: false,
};
describe("chat template rendering", () => {
  it("renders actual messages and optional generation prefix", () => {
    expect(renderChat(input)).toBe("<|im_start|>user\n你好 👋<|im_end|>\n<|im_start|>assistant\n");
    expect(renderChat({ ...input, generationPrompt: false })).toBe("<|im_start|>user\n你好 👋<|im_end|>\n");
  });
  it("supplies special tokens and thinking kwargs to model template", () => {
    expect(
      renderChat({
        ...input,
        template: "{{ bos_token }}{% if enable_thinking %}think{% else %}plain{% endif %}{{ eos_token }}",
        specialTokens: { bos_token: "<s>", eos_token: "</s>" },
      }),
    ).toBe("<s>plain</s>");
  });
  it("reports template role validation rather than manufacturing fallback", () => {
    expect(() =>
      renderChat({
        ...input,
        template: "{% if messages[0]['role'] != 'system' %}{{ raise_exception('system required') }}{% endif %}",
      }),
    ).toThrow("system required");
  });
  it("preserves html as text and highlights literal special marker safely", () => {
    const value = "<script>alert(1)</script><s>[INST]hello<|im_end|>";
    const segments = chatSegments(value, ["<s>", "[INST]"]);
    expect(segments.map((part) => part.text).join("")).toBe(value);
    expect(segments.filter((part) => part.marker).map((part) => part.text)).toEqual(["<s>", "[INST]", "<|im_end|>"]);
  });
  it("bounds inputs and rendered output", () => {
    expect(() => renderChat({ ...input, messages: [] })).toThrow("1–64");
    expect(() => renderChat({ ...input, template: "a".repeat(65537) })).toThrow("64 KiB");
  });
});
