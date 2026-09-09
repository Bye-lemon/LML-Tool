import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
const enabledKey = "lml-tool-workspace-recovery-enabled";
const dataKey = "lml-tool-workspace-recovery-v1";
const record = {
  version: 1,
  savedAt: 1000,
  text: "共享文本",
  drafts: { "/nlp/diff": { primary: "旧 A", secondary: "旧 B" } },
  tasks: ["download"],
};
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("requires opt-in and preserves the last good record when saving exceeds the limit", async () => {
  const recovery = await import("@/lib/workspace-recovery");
  recovery.stageRecoveryDrafts(record);
  recovery.flushRecovery();
  expect(localStorage.getItem(dataKey)).toBeNull();
  recovery.setRecoveryEnabled(true);
  const good = localStorage.getItem(dataKey);
  recovery.stageRecoveryDrafts({ text: "中".repeat(400000), drafts: {} });
  recovery.flushRecovery();
  expect(localStorage.getItem(dataKey)).toBe(good);
  recovery.setRecoveryEnabled(false);
  expect(localStorage.getItem(dataKey)).toBeNull();
});
it("holds the previous session until a decision and protects current edits when restoring", async () => {
  localStorage.setItem(enabledKey, "1");
  localStorage.setItem(dataKey, JSON.stringify(record));
  const recovery = await import("@/lib/workspace-recovery");
  const workspace = await import("@/lib/nlp-workspace");
  const { result } = renderHook(() => workspace.useNlpWorkspace("/nlp/diff"));
  act(() => result.current.setText("本次 A"));
  recovery.flushRecovery();
  expect(JSON.parse(localStorage.getItem(dataKey)!).drafts["/nlp/diff"].primary).toBe("旧 A");
  act(() => {
    workspace.restoreNlpDrafts(record);
    recovery.resolveRecovery();
  });
  expect(result.current.text).toBe("本次 A");
  expect(JSON.parse(localStorage.getItem(dataKey)!).drafts["/nlp/diff"].primary).toBe("本次 A");
});
it("keeps an explicit shared-text replacement instead of restoring old scoped inputs", async () => {
  const workspace = await import("@/lib/nlp-workspace");
  workspace.setNlpText("本次共享输入");
  workspace.restoreNlpDrafts(record);
  const { result } = renderHook(() => workspace.useNlpWorkspace("/nlp/diff"));
  expect(result.current.text).toBe("本次共享输入");
});
it("rejects invalid schemas and pauses writes for unreadable saved data", async () => {
  localStorage.setItem(enabledKey, "1");
  localStorage.setItem(dataKey, "broken");
  const recovery = await import("@/lib/workspace-recovery");
  expect(() => recovery.parseRecovery(JSON.stringify({ ...record, version: 2 }))).toThrow();
  expect(() =>
    recovery.parseRecovery(JSON.stringify({ ...record, drafts: { __proto__bad: { primary: "", secondary: "" } } })),
  ).toThrow();
  recovery.stageRecoveryDrafts(record);
  recovery.flushRecovery();
  expect(localStorage.getItem(dataKey)).toBe("broken");
});
it("does not offer empty sessions and reports failed storage writes", async () => {
  localStorage.setItem(enabledKey, "1");
  localStorage.setItem(dataKey, JSON.stringify({ ...record, text: "", drafts: {}, tasks: [] }));
  const recovery = await import("@/lib/workspace-recovery");
  const { result } = renderHook(() => recovery.useWorkspaceRecovery());
  expect(result.current.pending).toBeNull();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  act(() => {
    recovery.stageRecoveryDrafts(record);
    recovery.flushRecovery();
  });
  expect(result.current.error).toContain("保存失败");
});
