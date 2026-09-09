import { describe, expect, it, vi } from "vitest";
import { createImageQueueReader } from "@/lib/image-gen-queue-reader";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
describe("image queue refresh coordination", () => {
  it("does not overlap slow polls or starve their result", async () => {
    const pending = deferred<number>();
    const read = vi.fn(() => pending.promise),
      publish = vi.fn();
    const reader = createImageQueueReader(read, publish, vi.fn());
    reader.activate();
    const first = reader.refresh();
    reader.refresh(false);
    reader.refresh(false);
    expect(read).toHaveBeenCalledTimes(1);
    pending.resolve(1);
    await first;
    expect(read).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(1);
  });
  it("ignores stale response and serially fetches the newer explicit refresh", async () => {
    const pending = deferred<number>();
    const read = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(2),
      publish = vi.fn();
    const reader = createImageQueueReader(read, publish, vi.fn());
    reader.activate();
    const first = reader.refresh();
    reader.refresh();
    expect(read).toHaveBeenCalledTimes(1);
    pending.resolve(1);
    await first;
    expect(read).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledExactlyOnceWith(2);
  });
  it("ignores a response after unmount and does not start another fetch", async () => {
    const pending = deferred<number>();
    const read = vi.fn(() => pending.promise),
      publish = vi.fn();
    const reader = createImageQueueReader(read, publish, vi.fn());
    reader.activate();
    const first = reader.refresh();
    reader.dispose();
    pending.resolve(1);
    await first;
    expect(publish).not.toHaveBeenCalled();
    await reader.refresh();
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("surfaces current errors and allows a later explicit recovery", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("mock failure")).mockResolvedValueOnce(2),
      publish = vi.fn(),
      fail = vi.fn();
    const reader = createImageQueueReader(read, publish, fail);
    reader.activate();
    await reader.refresh();
    expect(fail).toHaveBeenCalledOnce();
    await reader.refresh();
    expect(publish).toHaveBeenCalledWith(2);
  });
});
