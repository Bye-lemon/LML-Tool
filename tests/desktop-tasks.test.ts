import { afterEach, expect, it, vi } from "vitest";
import { setDesktopTask } from "@/lib/desktop-tasks";

const { setProgressBar } = vi.hoisted(() => ({ setProgressBar: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/tools-constants", () => ({ isTauriRuntime: () => true }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ setProgressBar }),
  ProgressBarStatus: {
    None: "none",
    Error: "error",
    Paused: "paused",
    Indeterminate: "indeterminate",
    Normal: "normal",
  },
}));

afterEach(() => {
  vi.useRealTimers();
});

it("refreshes the taskbar during continuous download progress and clears it when finished", async () => {
  vi.useFakeTimers();
  for (let step = 0; step < 50; step++) {
    setDesktopTask("streaming-download", { state: "running", progress: step * 2 });
    await vi.advanceTimersByTimeAsync(20);
  }
  expect(setProgressBar).toHaveBeenCalledTimes(10);
  expect(setProgressBar).toHaveBeenLastCalledWith({ status: "normal", progress: 98 });

  setDesktopTask("streaming-download", null);
  await vi.advanceTimersByTimeAsync(100);
  expect(setProgressBar).toHaveBeenLastCalledWith({ status: "none" });
});
