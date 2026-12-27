import { beforeEach, expect, it, vi } from "vitest";
import { readPdfPathBytes } from "@/lib/pdf-api";
import { installAppUpdate, type UpdateProgress } from "@/lib/app-update-api";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: native.invoke,
  Channel: class {
    onmessage?: (value: UpdateProgress) => void;
  },
}));
beforeEach(() => {
  native.invoke.mockReset();
});
it("does not read bytes after a refused PDF path grant and preserves structured errors", async () => {
  native.invoke.mockRejectedValueOnce({ code: "denied", message: "path denied", retryable: false });
  await expect(readPdfPathBytes("D:/private.pdf")).rejects.toMatchObject({ code: "denied", message: "path denied" });
  expect(native.invoke.mock.calls).toEqual([["sync_pdf_read_allowlist", { path: "D:/private.pdf" }, undefined]]);
});
it("preserves PDF binary bytes after authorization", async () => {
  native.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(new Uint8Array([0, 128, 255]).buffer);
  await expect(readPdfPathBytes("D:/selected.pdf")).resolves.toEqual(new Uint8Array([0, 128, 255]));
  expect(native.invoke.mock.calls.map(([command]) => command)).toEqual(["sync_pdf_read_allowlist", "read_pdf_binary"]);
});
it("keeps update progress connected to the native channel and normalizes install failures", async () => {
  const progress = vi.fn();
  native.invoke.mockImplementation(async (_command, args) => {
    args.onProgress.onmessage({ phase: "downloading", downloaded: 10, total: 100 });
    throw { code: "install_failed", message: "installation failed", retryable: false };
  });
  await expect(installAppUpdate("3.0.14", progress)).rejects.toMatchObject({ code: "install_failed" });
  expect(progress).toHaveBeenCalledWith({ phase: "downloading", downloaded: 10, total: 100 });
  expect(native.invoke).toHaveBeenCalledTimes(1);
});
