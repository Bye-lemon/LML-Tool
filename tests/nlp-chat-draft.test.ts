import { describe, expect, it } from "vitest";
import { CHAT_EXAMPLES, chatBudget, parseChatMessages } from "@/lib/nlp-chat-draft";
import { tokenizerReport } from "@/lib/nlp-tokenizer-report";

describe("chat import and budgets", () => {
  it("accepts exported messages and the standard messages envelope without changing content", () => {
    const messages = [{ role: "user", content: "你好\n👨‍👩‍👧‍👦\u200b" }];
    expect(parseChatMessages(JSON.stringify(messages))).toEqual(messages);
    expect(parseChatMessages(JSON.stringify({ messages }))).toEqual(messages);
    for (const example of CHAT_EXAMPLES)
      expect(parseChatMessages(JSON.stringify(example.messages))).toEqual(example.messages);
  });
  it("rejects unsupported tool calls, roles and multimodal content rather than silently dropping fields", () => {
    expect(() => parseChatMessages('[{"role":"assistant","content":"","tool_calls":[]}]')).toThrow("不支持的字段");
    expect(() => parseChatMessages('[{"role":"tool","content":"x"}]')).toThrow("role 必须");
    expect(() => parseChatMessages('[{"role":"user","content":[]}]')).toThrow("不支持多模态");
    expect(() => parseChatMessages('{"messages":[],"model":"other"}')).toThrow("外层对象");
  });
  it("bounds message count, utf8 payload and malformed JSON", () => {
    expect(() => parseChatMessages("[]")).toThrow("1–64");
    expect(() => parseChatMessages("oops")).toThrow("JSON 格式无效");
    expect(() =>
      parseChatMessages(JSON.stringify(Array.from({ length: 65 }, () => ({ role: "user", content: "" })))),
    ).toThrow("1–64");
    expect(() => parseChatMessages(JSON.stringify([{ role: "user", content: "汉".repeat(50000) }]))).toThrow("128 KiB");
    expect(() => parseChatMessages(" ".repeat(256 * 1024 + 1))).toThrow("256 KiB");
  });
  it("includes output reservation in remaining context and indicates over-budget input", () => {
    expect(chatBudget(1000, 4096, 1024)).toEqual({ used: 2024, remaining: 2072, percentage: (2024 / 4096) * 100 });
    expect(chatBudget(4096, 4096, 512)).toEqual({ used: 4608, remaining: -512, percentage: 100 });
  });
});

it("exports reproducible tokenizer inputs, offsets, special tokens and per-model failures", () => {
  const tokens = [
    { id: 1, token: "<bos>", start: 0, end: 0, special: true },
    { id: 2, token: "👋", start: 0, end: 2, special: false },
  ];
  const report = tokenizerReport(
    "👋",
    true,
    [
      { model: "org/a", result: { tokens, decoded: "👋" } },
      { model: "org/b", error: "broken" },
    ],
    [
      {
        model: "org/a",
        algorithm: "BPE",
        vocab_size: 10,
        bytes: 100,
        repository: { revision: "commit", files: [], tokenizer_class: "Fast" },
      },
    ],
  );
  expect(report).toMatchObject({ text: "👋", characters: 1, utf8Bytes: 4, addSpecialTokens: true });
  expect(report.models[0]).toMatchObject({
    model: "org/a",
    revision: "commit",
    tokenCount: 2,
    specialTokenCount: 1,
    charactersPerToken: 0.5,
    tokens,
  });
  expect(report.models[1]).toMatchObject({ model: "org/b", error: "broken" });
});
