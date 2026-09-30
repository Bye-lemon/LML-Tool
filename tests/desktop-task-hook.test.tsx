import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDesktopTask } from "@/hooks/useDesktopTask";
const mock = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock("@/lib/desktop-tasks", () => ({ setDesktopTask: mock.set }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("updates progress without temporarily removing the running task", () => {
  const view = renderHook(({ progress }) => useDesktopTask(true, progress), { initialProps: { progress: 10 } });
  const id = mock.set.mock.calls[0][0];
  view.rerender({ progress: 30 });
  expect(mock.set.mock.calls).toEqual([
    [id, { state: "running", progress: 10 }],
    [id, { state: "running", progress: 30 }],
  ]);
  view.unmount();
  expect(mock.set).toHaveBeenLastCalledWith(id, null);
});
