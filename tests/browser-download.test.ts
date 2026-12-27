import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { downloadBlob } from "@/lib/browser-download";

const mocks = vi.hoisted(() => ({
  native: false,
  save: vi.fn(),
  allow: vi.fn(),
  write: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => mocks.native }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("@/lib/tauri-commands", () => ({ syncFileSaveAllowlist: mocks.allow }));
vi.mock("@/lib/native-file-io", () => ({ writePathBytes: mocks.write }));
vi.mock("@/lib/toast", () => ({ toast: mocks }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.native = false;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("reports completion only after an authorized native write", async () => {
  mocks.native = true;
  mocks.save.mockResolvedValue("D:\\report.bin");
  mocks.allow.mockResolvedValue(undefined);
  let finish!: () => void;
  mocks.write.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const blob = { arrayBuffer: async () => new Uint8Array([0, 255, 42]).buffer } as Blob;
  downloadBlob(blob, "report.bin");
  await waitFor(() => expect(mocks.write).toHaveBeenCalledWith("D:\\report.bin", new Uint8Array([0, 255, 42])));
  expect(mocks.allow).toHaveBeenCalledWith("D:\\report.bin");
  expect(mocks.success).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("文件已保存", "D:\\report.bin"));
});

it("cancellation never writes and failed writes never report success", async () => {
  mocks.native = true;
  mocks.save.mockResolvedValueOnce(null).mockResolvedValueOnce("D:\\report.bin");
  downloadBlob(new Blob(), "report.bin");
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith("已取消保存", "report.bin"));
  expect(mocks.write).not.toHaveBeenCalled();
  mocks.write.mockRejectedValue(new Error("disk full"));
  downloadBlob({ arrayBuffer: async () => new ArrayBuffer(0) } as Blob, "report.bin");
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("保存失败", "disk full"));
  expect(mocks.success).not.toHaveBeenCalled();
});

it("queues multiple native exports and checks the native size limit before conversion", async () => {
  mocks.native = true;
  mocks.save.mockResolvedValue(null);
  downloadBlob(new Blob(), "first.bin");
  downloadBlob(new Blob(), "second.bin");
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith("已取消保存", "second.bin"));
  expect(mocks.save.mock.calls.map(([options]) => options.defaultPath)).toEqual(["first.bin", "second.bin"]);
  mocks.save.mockClear();
  const arrayBuffer = vi.fn();
  downloadBlob({ size: 64 * 1024 * 1024 + 1, arrayBuffer } as unknown as Blob, "large.bin");
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("保存失败", expect.stringContaining("64 MB")));
  expect(mocks.save).not.toHaveBeenCalled();
  expect(arrayBuffer).not.toHaveBeenCalled();
});

it.each([false, true])("cleans up the anchor and defers URL release when click fails: %s", async (fails) => {
  vi.useFakeTimers();
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:download";
      static override revokeObjectURL = revoke;
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.isConnected).toBe(true);
    expect(this.download).toBe("report.json");
    if (fails) throw new Error("download failed");
  });
  const run = () => downloadBlob(new Blob(["{}"]), "report.json");
  await expect(run()).resolves.toBe(!fails);
  if (fails) expect(mocks.error).toHaveBeenCalledWith("下载失败", "download failed");
  expect(document.querySelector('a[download="report.json"]')).toBeNull();
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:download");
});

it("returns false and reports object URL creation failures", async () => {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => {
        throw new Error("allocation failed");
      };
    },
  );
  await expect(downloadBlob(new Blob(), "report.bin")).resolves.toBe(false);
  expect(mocks.error).toHaveBeenCalledWith("下载失败", "allocation failed");
  expect(mocks.info).not.toHaveBeenCalled();
});
