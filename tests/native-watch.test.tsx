import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNativeWatch } from "@/hooks/useNativeWatch";
import type { NativeChange } from "@/lib/generated/ipc-types";

const mock = vi.hoisted(() => ({ invoke: vi.fn(), channels: [] as { onmessage: (event: NativeChange) => void }[] }));
vi.mock("@/lib/command-error", () => ({ invokeCommand: mock.invoke }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = (_event: NativeChange) => {};
    constructor() {
      mock.channels.push(this);
    }
  },
}));
beforeEach(() => {
  vi.useFakeTimers();
  mock.channels.length = 0;
  mock.invoke
    .mockReset()
    .mockImplementation(async (command: string) => (command === "native_watch_subscribe" ? 7 : undefined));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const settle = () =>
  act(async () => {
    await Promise.resolve();
  });
const emit = (kind: string, scope = "trace") =>
  act(() => mock.channels.at(-1)!.onmessage({ kind, scope, message: null }));

it("uses the latest committed callback without recreating the native subscription", async () => {
  const old = vi.fn();
  const next = vi.fn();
  const view = renderHook(({ callback }) => useNativeWatch("trace", true, callback), {
    initialProps: { callback: old },
  });
  await settle();
  emit("ready");
  view.rerender({ callback: next });
  emit("changed", "configuration");
  expect(old).toHaveBeenCalledTimes(1);
  expect(next).toHaveBeenCalledWith("configuration");
  expect(mock.channels).toHaveLength(1);
});

it("refreshes on ready and changes, releases hidden subscriptions and resubscribes on visibility", async () => {
  const changed = vi.fn();
  const view = renderHook(() => useNativeWatch("trace", true, changed));
  await settle();
  emit("ready");
  expect(view.result.current.ready).toBe(true);
  emit("changed");
  expect(changed).toHaveBeenCalledTimes(2);
  act(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(view.result.current.ready).toBe(false);
  expect(mock.invoke).toHaveBeenCalledWith("native_watch_unsubscribe", { subscription: 7 });
  emit("changed");
  expect(changed).toHaveBeenCalledTimes(2);
  act(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await settle();
  expect(mock.channels).toHaveLength(2);
  emit("ready");
  expect(changed).toHaveBeenCalledTimes(3);
});

it("falls back on failure, coalesces retry timers and cancels retry on unmount", async () => {
  const view = renderHook(() => useNativeWatch("trace", true, vi.fn()));
  await settle();
  emit("ready");
  emit("unavailable");
  emit("unavailable");
  expect(view.result.current.ready).toBe(false);
  expect(view.result.current.error).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(mock.channels).toHaveLength(2);
  expect(mock.invoke).toHaveBeenCalledWith("native_watch_unsubscribe", { subscription: 7 });
  emit("unavailable");
  view.unmount();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mock.channels).toHaveLength(2);
});

it("releases a late subscription result after unmount", async () => {
  let resolve!: (id: number) => void;
  mock.invoke.mockImplementation((command: string) =>
    command === "native_watch_subscribe"
      ? new Promise<number>((done) => {
          resolve = done;
        })
      : Promise.resolve(),
  );
  const view = renderHook(() => useNativeWatch("system", true, vi.fn()));
  view.unmount();
  await act(async () => {
    resolve(42);
  });
  expect(mock.invoke).toHaveBeenCalledWith("native_watch_unsubscribe", { subscription: 42 });
});
