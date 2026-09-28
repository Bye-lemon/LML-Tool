import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskCenter } from "@/components/layout/TaskCenter";
import type { TaskSnapshot } from "@/lib/generated/ipc-types";
const mock = vi.hoisted(() => ({
  invoke: vi.fn(),
  channel: null as null | { onmessage: (value: TaskSnapshot[]) => void },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mock.invoke,
  Channel: class {
    onmessage = () => {};
    constructor() {
      mock.channel = this;
    }
  },
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  mock.invoke.mockReset();
});
it("uses pushed states, requests cancellation and unsubscribes on unmount", async () => {
  mock.invoke.mockImplementation(async (command: string) => (command === "task_subscribe" ? 7 : undefined));
  const view = render(<TaskCenter />);
  await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("task_subscribe", expect.anything()));
  const task: TaskSnapshot = {
    id: 8,
    kind: "vector_analysis",
    state: "queued",
    progress: null,
    createdAtMs: 1,
    startedAtMs: null,
    finishedAtMs: null,
    error: null,
  };
  act(() => mock.channel?.onmessage([task]));
  await userEvent.click(screen.getByRole("button", { name: "任务资源管理器，1 项进行中" }));
  expect(screen.getByText("等待计算资源")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消任务" }));
  expect(mock.invoke).toHaveBeenCalledWith("task_cancel", { id: 8 });
  act(() => mock.channel?.onmessage([{ ...task, state: "cancel_requested" }]));
  expect(screen.getByRole("button", { name: "取消任务" })).toBeDisabled();
  await userEvent.click(screen.getByRole("combobox", { name: "任务状态筛选" }));
  await userEvent.click(screen.getByRole("option", { name: "失败" }));
  expect(screen.getByText("没有符合筛选条件的任务。")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "取消任务" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("combobox", { name: "任务状态筛选" }));
  await userEvent.click(screen.getByRole("option", { name: "进行中" }));
  expect(screen.getByRole("button", { name: "取消任务" })).toBeDisabled();
  view.unmount();
  expect(mock.invoke).toHaveBeenCalledWith("task_unsubscribe", { subscription: 7 });
});

it("computes interval rates and pauses sampling while the document is hidden", async () => {
  vi.useFakeTimers();
  let clock = 0;
  let calls = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  mock.invoke.mockImplementation(async (command: string) => {
    if (command === "task_subscribe") return 7;
    if (command === "task_resource_report") {
      calls++;
      return {
        process: {
          cpuMs: calls * 1000,
          workingSetBytes: 1048576,
          privateBytes: 2097152,
          readBytes: calls * 1048576,
          writeBytes: 0,
        },
        tasks: [],
      };
    }
  });
  render(<TaskCenter />);
  act(() => screen.getByRole("button", { name: "任务资源管理器" }).click());
  await act(async () => {
    await Promise.resolve();
  });
  clock = 2000;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(screen.getByText("50.0%")).toBeInTheDocument();
  expect(screen.getByText("0.5 MiB/s / 0.0 MiB/s")).toBeInTheDocument();
  act(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(calls).toBe(2);
  act(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(calls).toBe(3);
  expect(screen.queryByText("50.0%")).not.toBeInTheDocument();
});

it("samples resources only while the panel is open and labels unavailable counters", async () => {
  vi.useFakeTimers();
  mock.invoke.mockImplementation(async (command: string) => {
    if (command === "task_subscribe") return 7;
    if (command === "task_resource_report")
      return {
        process: { cpuMs: 1500, workingSetBytes: 1048576, privateBytes: null, readBytes: 0, writeBytes: 0 },
        tasks: [],
      };
  });
  const view = render(<TaskCenter />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(mock.invoke).not.toHaveBeenCalledWith("task_resource_report");
  act(() => screen.getByRole("button", { name: "任务资源管理器" }).click());
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText("应用资源用量")).toBeInTheDocument();
  expect(screen.getByText("不可用")).toBeInTheDocument();
  expect(screen.getByText("1.50 秒")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  const samples = () => mock.invoke.mock.calls.filter(([command]) => command === "task_resource_report").length;
  expect(samples()).toBe(3);
  view.unmount();
  await vi.advanceTimersByTimeAsync(4000);
  expect(samples()).toBe(3);
});
