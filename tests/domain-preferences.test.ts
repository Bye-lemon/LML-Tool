import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  loadChatVoiceSettings,
  saveChatVoiceSettings,
  loadSavedVoices,
  saveSavedVoices,
} from "@/lib/minimax-preferences";
import {
  loadApplicationFilter,
  saveApplicationFilter,
  loadTraceLibraryOpen,
  saveTraceLibraryOpen,
} from "@/lib/agent-trace/preferences";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());
it("reads existing keys and preserves legacy numeric voice speeds", () => {
  localStorage.setItem("lml-tool.chat-voice.v1", JSON.stringify({ voice: "existing", speed: "1.5" }));
  expect(loadChatVoiceSettings()).toEqual({ voice: "existing", speed: 1.5 });
  saveApplicationFilter("workbuddy");
  saveTraceLibraryOpen(false);
  expect(localStorage.getItem("lml:agent-trace:application")).toBe("workbuddy");
  expect(localStorage.getItem("lml:codex-trace:library-open")).toBe("false");
  expect(loadApplicationFilter()).toBe("workbuddy");
  expect(loadTraceLibraryOpen()).toBe(false);
});
it("falls back on damaged data without overwriting it", () => {
  localStorage.setItem("lml-tool.chat-voice.v1", "broken");
  localStorage.setItem("lml-tool.minimax.voices.v1", '{"items":false}');
  expect(loadChatVoiceSettings()).toEqual({ voice: "female-shaonv", speed: 1 });
  expect(loadSavedVoices()).toMatchObject({ items: [], error: expect.stringContaining("无法读取") });
  expect(localStorage.getItem("lml-tool.chat-voice.v1")).toBe("broken");
  expect(saveSavedVoices([{ id: "custom-id", name: "自定义", source: "custom" }])).toBe(true);
  expect(loadSavedVoices()).toEqual({ items: [{ id: "custom-id", name: "自定义", source: "custom" }], error: "" });
});
it("reports write failures without disabling the caller's in-memory controls", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  expect(saveChatVoiceSettings({ voice: "valid", speed: 1 })).toBe(false);
  expect(saveSavedVoices([])).toBe(false);
  expect(() => {
    saveApplicationFilter("codex");
    saveTraceLibraryOpen(false);
  }).not.toThrow();
});
