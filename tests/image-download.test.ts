import { beforeEach, expect, it, vi } from "vitest";
import { downloadGeneratedImage, pickSavePath } from "@/components/image-gen/downloadImage";

const mocks = vi.hoisted(() => ({
  native: true,
  save: vi.fn(),
  fallback: vi.fn(),
  authorize: vi.fn(),
  write: vi.fn(),
  download: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => mocks.native }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("@/lib/tauri-commands", () => ({
  pickSaveFileForDecode: mocks.fallback,
  syncFileSaveAllowlist: mocks.authorize,
  writeBase64ToFile: mocks.write,
}));
vi.mock("@/lib/browser-download", () => ({ downloadBytes: mocks.download }));
vi.mock("@/lib/feedback", () => ({ notifyOperationSuccess: mocks.success, notifyOperationError: mocks.error }));
vi.mock("@/lib/image-format", () => ({
  detectImageFormatFromBytes: () => ({ ext: "png", mime: "image/png" }),
  formatToExtension: () => "png",
  imageHasAlphaChannel: () => false,
  saveExtensionsForImage: () => ["png"],
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.native = true;
});

it("treats native cancellation as final without reopening the fallback dialog", async () => {
  mocks.save.mockResolvedValue(null);
  await expect(pickSavePath("image.png")).resolves.toBeNull();
  expect(mocks.fallback).not.toHaveBeenCalled();
  expect(mocks.authorize).not.toHaveBeenCalled();
});

it("falls back only when the primary dialog throws and authorizes its result", async () => {
  mocks.save.mockRejectedValue(new Error("dialog unavailable"));
  mocks.fallback.mockResolvedValue("D:\\image.png");
  await expect(pickSavePath("image.png")).resolves.toBe("D:\\image.png");
  expect(mocks.authorize).toHaveBeenCalledWith("D:\\image.png");
});

it.each([true, false])("does not claim browser image dispatch %s wrote a file", async (dispatched) => {
  mocks.native = false;
  mocks.download.mockResolvedValue(dispatched);
  await downloadGeneratedImage({ b64: "AA==", output_format: "png" }, 0);
  expect(mocks.download).toHaveBeenCalledOnce();
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});
