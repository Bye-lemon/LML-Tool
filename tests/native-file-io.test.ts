import { beforeEach, expect, it, vi } from "vitest";
import { readPathBytes, writePathBytes } from "@/lib/native-file-io";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), allow: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/tauri-commands", () => ({ syncFileReadAllowlist: mocks.allow }));
beforeEach(() => vi.clearAllMocks());
it("authorizes a native read and preserves every returned byte", async () => {
  mocks.invoke.mockResolvedValue(new Uint8Array([0, 255, 42]).buffer);
  expect(await readPathBytes("D:\\中文.bin")).toEqual(new Uint8Array([0, 255, 42]));
  expect(mocks.allow).toHaveBeenCalledWith("D:\\中文.bin");
  expect(mocks.invoke).toHaveBeenCalledWith("read_binary_file", { path: "D:\\中文.bin" }, undefined);
  expect(mocks.allow.mock.invocationCallOrder[0]).toBeLessThan(mocks.invoke.mock.invocationCallOrder[0]);
});
it("sends raw bytes and a lossless Unicode path header without granting write authorization", async () => {
  const bytes = new Uint8Array([0, 255, 42]);
  await writePathBytes("D:\\中文.bin", bytes);
  const [command, body, options] = mocks.invoke.mock.calls[0];
  expect(command).toBe("write_binary_file");
  expect(body).toBe(bytes);
  const hex: string = options.headers["x-lml-path"];
  const decoded = Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  expect(new TextDecoder().decode(decoded)).toBe("D:\\中文.bin");
  expect(mocks.allow).not.toHaveBeenCalled();
});
it("rejects oversized data before invoking native code and propagates errors", async () => {
  await expect(writePathBytes("D:\\large.bin", new Uint8Array(64 * 1024 * 1024 + 1))).rejects.toThrow("文件过大");
  expect(mocks.invoke).not.toHaveBeenCalled();
  mocks.invoke.mockRejectedValue("disk full");
  await expect(writePathBytes("D:\\out.bin", new Uint8Array())).rejects.toThrow("disk full");
});
