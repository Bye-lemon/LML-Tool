import { beforeEach, expect, it, vi } from "vitest";
import { readPathBytes } from "@/lib/native-file-io";

const api = vi.hoisted(() => ({ syncFileReadAllowlist: vi.fn(), encodeFileAsBase64: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => api);
beforeEach(() => vi.resetAllMocks());

it("authorizes the selected path before reading and decoding binary data", async () => {
  api.syncFileReadAllowlist.mockResolvedValue(undefined);
  api.encodeFileAsBase64.mockResolvedValue("AP+A");
  expect(await readPathBytes("D:\\images\\输入.png")).toEqual(new Uint8Array([0, 255, 128]));
  expect(api.syncFileReadAllowlist).toHaveBeenCalledWith("D:\\images\\输入.png");
  expect(api.encodeFileAsBase64).toHaveBeenCalledWith("D:\\images\\输入.png", false);
  expect(api.syncFileReadAllowlist.mock.invocationCallOrder[0]).toBeLessThan(
    api.encodeFileAsBase64.mock.invocationCallOrder[0],
  );
});

it("never reads a file when authorization fails", async () => {
  api.syncFileReadAllowlist.mockRejectedValue(new Error("denied"));
  await expect(readPathBytes("D:\\private.png")).rejects.toThrow("denied");
  expect(api.encodeFileAsBase64).not.toHaveBeenCalled();
});
