import { describe, expect, it } from "vitest";
import { normalizeMessages, repairSelectedMessageId } from "../../src/chat/history-guards.js";

describe("history guards", () => {
  it("normalizes invalid message payloads", () => {
    expect(normalizeMessages(null)).toEqual([]);
    expect(normalizeMessages("x")).toEqual([]);
    expect(normalizeMessages([null, 1, { id: "m1", role: "user" }])).toEqual([
      { id: "m1", role: "user" },
    ]);
  });

  it("keeps original order without re-sorting", () => {
    const messages = [
      { id: "u1", role: "user", created_at: 100 },
      { id: "a1", role: "assistant", parent_id: "u1", created_at: 100 },
      { id: "u2", role: "user", created_at: 100 },
      { id: "a2", role: "assistant", parent_id: "u2", created_at: 100 },
    ];
    expect(normalizeMessages(messages).map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("keeps selected id when message exists", () => {
    const messages = [{ id: "a1", role: "assistant" }, { id: "u1", role: "user" }];
    expect(repairSelectedMessageId(messages, "a1")).toEqual({
      selectedMessageId: "a1",
      repaired: false,
    });
  });

  it("falls back to latest assistant when selected id is stale", () => {
    const messages = [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant" },
      { id: "a2", role: "assistant" },
    ];
    expect(repairSelectedMessageId(messages, "missing")).toEqual({
      selectedMessageId: "a2",
      repaired: true,
    });
  });

  it("falls back to null when no assistant exists", () => {
    const messages = [{ id: "u1", role: "user" }];
    expect(repairSelectedMessageId(messages, "missing")).toEqual({
      selectedMessageId: null,
      repaired: true,
    });
  });
});
