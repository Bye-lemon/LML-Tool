import { afterEach, expect, it, vi } from "vitest";
import { downloadBlob } from "@/lib/browser-download";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([false, true])("cleans up the anchor and defers URL release when click fails: %s", (fails) => {
  vi.useFakeTimers();
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:download";
      static revokeObjectURL = revoke;
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.isConnected).toBe(true);
    expect(this.download).toBe("report.json");
    if (fails) throw new Error("download failed");
  });
  const run = () => downloadBlob(new Blob(["{}"]), "report.json");
  if (fails) expect(run).toThrow("download failed");
  else run();
  expect(document.querySelector('a[download="report.json"]')).toBeNull();
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:download");
});
