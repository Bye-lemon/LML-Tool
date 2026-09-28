import { beforeEach, expect, it, vi } from "vitest";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";

const mocks = vi.hoisted(() => ({
  desktop: true,
  pick: vi.fn(),
  authorize: vi.fn(),
  write: vi.fn(),
  writeBytes: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => mocks.desktop }));
vi.mock("@/components/image-gen/downloadImage", () => ({ pickSavePath: mocks.pick }));
vi.mock("@/lib/tauri-commands", () => ({
  syncFileSaveAllowlist: mocks.authorize,
  writeTextToFile: mocks.write,
  writeBase64ToFile: mocks.writeBytes,
}));
vi.mock("@/lib/feedback", () => ({ notifyOperationSuccess: mocks.success, notifyOperationError: mocks.error }));
vi.mock("@/lib/visual/image-io", async (original) => ({
  ...(await original<typeof import("@/lib/visual/image-io")>()),
  downloadBytes: mocks.download,
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.desktop = true;
});

it("does not write or announce success after cancelling either picker", async () => {
  mocks.pick.mockResolvedValue(null);
  await saveEnvelope({ toolId: "canny", version: 1, params: {} });
  await savePngBytes(new Uint8Array([1]), "image.png");
  expect(mocks.authorize).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.writeBytes).not.toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
});

it("authorizes the final JSON path and stops on authorization failure", async () => {
  mocks.pick.mockResolvedValue("D:\\params");
  mocks.authorize.mockRejectedValue(new Error("denied"));
  await saveEnvelope({ toolId: "canny", version: 1, params: {} });
  expect(mocks.authorize).toHaveBeenCalledWith("D:\\params.json");
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledWith("保存参数失败", expect.any(Error));
});

it("downloads PNG bytes directly in the browser without native APIs", async () => {
  mocks.desktop = false;
  const bytes = new Uint8Array([0, 255]);
  await savePngBytes(bytes, "mask.png");
  expect(mocks.download).toHaveBeenCalledWith(bytes, "image/png", "mask.png");
  expect(mocks.pick).not.toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
});

it("waits for browser dispatch and never claims a failed download was saved", async () => {
  mocks.desktop = false;
  let finish!: (value: boolean) => void;
  mocks.download.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  let settled = false;
  const pending = savePngBytes(new Uint8Array([1]), "mask.png").then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  finish(false);
  await pending;
  expect(mocks.success).not.toHaveBeenCalled();
});
