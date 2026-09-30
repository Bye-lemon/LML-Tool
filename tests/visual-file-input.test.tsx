import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useVisualSource } from "@/hooks/useVisualSource";
import { getVisualValue } from "@/lib/visual/workspace";

const mock = vi.hoisted(() => ({ error: vi.fn(), decode: vi.fn(), open: vi.fn(), read: vi.fn(), native: false }));
vi.mock("@/lib/feedback", () => ({ notifyOperationError: mock.error }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => mock.native }));
vi.mock("@/lib/native-file-io", () => ({ readPathBytes: mock.read }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mock.open }));
vi.mock("@/lib/visual/image-io", async (original) => ({
  ...(await original<typeof import("@/lib/visual/image-io")>()),
  decodeImageBytes: mock.decode,
}));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const file = (name: string, read = Promise.resolve(new ArrayBuffer(2))) => ({ name, arrayBuffer: () => read }) as File;
beforeEach(() => {
  vi.clearAllMocks();
  mock.native = false;
});
afterEach(cleanup);

it("skips a superseded file read and preserves the latest import", async () => {
  const read = deferred<ArrayBuffer>();
  const load = vi.fn().mockResolvedValue(undefined);
  const view = renderHook(() => useVisualFileInput(load));
  const old = view.result.current.loadFiles([file("old.png", read.promise)]);
  await view.result.current.loadFiles([file("new.png")]);
  read.resolve(new ArrayBuffer(4));
  await old;
  expect(load).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledWith(expect.any(Uint8Array), "new.png", expect.any(AbortSignal));
  expect(mock.error).not.toHaveBeenCalled();
});
it("discards decoding that finishes after a new image or clear", async () => {
  const decode = deferred<{ imageData: ImageData }>();
  const oldImage = new ImageData(1, 1);
  const newImage = new ImageData(2, 1);
  mock.decode.mockReturnValueOnce(decode.promise).mockResolvedValue({ imageData: newImage });
  const view = renderHook(() => useVisualSource("race-test"));
  await act(async () => {
    view.result.current.dropzone.onFiles([file("old.png")]);
  });
  await act(async () => {
    view.result.current.dropzone.onFiles([file("new.png")]);
  });
  expect(view.result.current.source).toBe(newImage);
  await act(async () => {
    decode.resolve({ imageData: oldImage });
  });
  expect(view.result.current.source).toBe(newImage);
  const clearing = deferred<{ imageData: ImageData }>();
  mock.decode.mockReturnValueOnce(clearing.promise);
  await act(async () => {
    view.result.current.dropzone.onFiles([file("cleared.png")]);
  });
  act(() => view.result.current.setSource(null));
  await act(async () => {
    clearing.resolve({ imageData: oldImage });
  });
  expect(view.result.current.source).toBeNull();
  expect(mock.error).not.toHaveBeenCalled();
});
it("does not repopulate persisted state after route unmount", async () => {
  const decode = deferred<{ imageData: ImageData }>();
  mock.decode.mockReturnValueOnce(decode.promise);
  const view = renderHook(() => useVisualSource("unmount-test"));
  await act(async () => {
    view.result.current.dropzone.onFiles([file("late.png")]);
  });
  view.unmount();
  await act(async () => {
    decode.resolve({ imageData: new ImageData(1, 1) });
  });
  expect(getVisualValue("unmount-test", "source", null)).toBeNull();
});
it("invalidates an old import when receiving a workspace asset", async () => {
  const decode = deferred<{ imageData: ImageData }>();
  mock.decode.mockReturnValueOnce(decode.promise);
  const view = renderHook(() => useVisualSource("transfer-test"));
  await act(async () => {
    view.result.current.dropzone.onFiles([file("late.png")]);
  });
  const image = new ImageData(3, 1);
  act(() =>
    view.result.current.input.receive({
      id: "shared",
      image,
      label: "shared",
      kind: "image",
      parentIds: [],
      sourceTool: "other",
      createdAt: 1,
    }),
  );
  await act(async () => {
    decode.resolve({ imageData: new ImageData(1, 1) });
  });
  expect(view.result.current.source).toBe(image);
});
it("shares revision protection with the native picker and preserves authorized paths", async () => {
  mock.native = true;
  mock.open.mockResolvedValue("D:/images/native.png");
  const read = deferred<Uint8Array>();
  mock.read.mockReturnValueOnce(read.promise);
  const load = vi.fn().mockResolvedValue(undefined);
  const view = renderHook(() => useVisualFileInput(load));
  const native = view.result.current.pickNative();
  await act(async () => {});
  await view.result.current.loadFiles([file("browser.png")]);
  read.resolve(new Uint8Array([1]));
  await native;
  expect(mock.read).toHaveBeenCalledWith("D:/images/native.png");
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][1]).toBe("browser.png");
});
it("silences an obsolete error but reports an active failure", async () => {
  const read = deferred<ArrayBuffer>();
  const load = vi.fn().mockRejectedValue(new Error("active decode failed"));
  const view = renderHook(() => useVisualFileInput(load));
  const old = view.result.current.loadFiles([file("old.png", read.promise)]);
  view.result.current.cancelLoad();
  read.reject(new Error("old read failed"));
  await old;
  expect(mock.error).not.toHaveBeenCalled();
  await view.result.current.loadFiles([file("new.png")]);
  expect(mock.error).toHaveBeenCalledOnce();
});
