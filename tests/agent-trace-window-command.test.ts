import { afterEach, expect, it, vi } from "vitest";
import { invokeCommand } from "@/lib/command-error";
import { openTraceWorkbench } from "@/lib/agent-trace/workbench";

vi.mock("@/lib/command-error", () => ({ invokeCommand: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("reports a native window creation failure and clears its timeout", async () => {
  vi.useFakeTimers();
  vi.mocked(invokeCommand).mockRejectedValue(new Error("创建独立工作台失败"));
  await expect(openTraceWorkbench(new URLSearchParams("session=a&tab=raw"))).rejects.toThrow("创建独立工作台失败");
  expect(invokeCommand).toHaveBeenCalledWith("open_codex_workbench", { query: "session=a&tab=raw" });
  expect(vi.getTimerCount()).toBe(0);
});

it("ends the busy state with an actionable error if native creation never returns", async () => {
  vi.useFakeTimers();
  vi.mocked(invokeCommand).mockImplementation(() => new Promise(() => {}));
  const request = expect(openTraceWorkbench(new URLSearchParams())).rejects.toThrow("打开独立工作台超时");
  await vi.advanceTimersByTimeAsync(15000);
  await request;
  expect(vi.getTimerCount()).toBe(0);
});
