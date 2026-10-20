import { describe, expect, it } from "vitest";
import { selectChatModel } from "@/lib/minimax-models";

describe("account model selection", () => {
  const catalog = { models: ["account-new", "account-old"], defaultModel: "account-new" };
  it("uses the account default without a fixed model ID", () => {
    expect(selectChatModel(catalog, "")).toBe("account-new");
    expect(selectChatModel({ ...catalog, defaultModel: "missing" }, "")).toBe("account-new");
  });
  it("preserves an available explicit selection", () => {
    expect(selectChatModel(catalog, "account-old")).toBe("account-old");
  });
  it("requires reselection when a saved model disappears", () => {
    expect(() => selectChatModel(catalog, "removed")).toThrow("重新选择");
  });
  it("does not invent a fallback for an empty account", () => {
    expect(() => selectChatModel({ models: [], defaultModel: null }, "")).toThrow("未返回可用");
  });
});
