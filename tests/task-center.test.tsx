import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskCenter } from "@/components/layout/TaskCenter";
import type { ActivitySnapshot } from "@/lib/generated/specta-bindings";
const mock = vi.hoisted(() => ({
  invoke: vi.fn(),
  channel: null as null | { onmessage: (value: ActivitySnapshot[]) => void },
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
let pushed: ActivitySnapshot[] = [];
const push = (list: ActivitySnapshot[]) => {
  pushed = list;
  act(() => mock.channel?.onmessage(list));
};
const diagnostics = { available: true, droppedEvents: 0, writeFailures: 0, error: null };
const emptyChildren = {
  count: 0,
  cpuMs: null,
  workingSetBytes: null,
  privateBytes: null,
  readBytes: null,
  writeBytes: null,
};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  mock.invoke.mockReset();
  pushed = [];
});
const activity = (overrides: Partial<ActivitySnapshot> = {}): ActivitySnapshot => ({
  id: "compute:8",
  source: "compute",
  title: "向量分析",
  detail: "#8",
  state: "queued",
  progress: null,
  action: "取消任务",
  createdAtMs: 1,
  startedAtMs: null,
  finishedAtMs: null,
  error: null,
  ...overrides,
});
it("renders pushed activities, cancels through the unified entry and unsubscribes on unmount", async () => {
  mock.invoke.mockImplementation(async (command: string) => {
    if (command === "activity_subscribe") return 7;
    if (command === "activity_list") return pushed;
    if (command === "task_diagnostics_status") return diagnostics;
  });
  const view = render(<TaskCenter />);
  await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("activity_subscribe", expect.anything(), undefined));
  push([activity()]);
  await userEvent.click(screen.getByRole("button", { name: "任务资源管理器，1 项进行中" }));
  expect(screen.getByText("向量分析")).toBeInTheDocument();
  expect(screen.getByText("等待执行")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消任务" }));
  expect(mock.invoke).toHaveBeenCalledWith("activity_cancel", { id: "compute:8" }, undefined);
  push([activity({ state: "cancel_requested", action: null })]);
  expect(screen.getByText("正在取消，等待当前步骤结束")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "取消任务" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "失败" }));
  expect(screen.getByText("没有失败的活动。")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "进行中" }));
  expect(screen.getByText("正在取消，等待当前步骤结束")).toBeInTheDocument();
  view.unmount();
  expect(mock.invoke).toHaveBeenCalledWith("activity_unsubscribe", { subscription: 7 }, undefined);
});

it("labels sources and keeps only cancellable rows actionable", async () => {
  mock.invoke.mockImplementation(async (command: string) => {
    if (command === "activity_subscribe") return 7;
    if (command === "activity_list") return pushed;
    if (command === "task_diagnostics_status") return diagnostics;
  });
  render(<TaskCenter />);
  await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("activity_subscribe", expect.anything(), undefined));
  push([
    activity({
      id: "transfer:1",
      source: "transfer",
      title: "模型下载",
      detail: "Qwen2.5-7B",
      state: "running",
      progress: 0.42,
    }),
    activity({
      id: "image:abc",
      source: "image_gen",
      title: "生图生成",
      detail: "a cat",
      state: "running",
      progress: null,
      action: null,
    }),
  ]);
  await userEvent.click(screen.getByRole("button", { name: "任务资源管理器，2 项进行中" }));
  expect(screen.getByText("模型下载")).toBeInTheDocument();
  expect(screen.getByText("下载")).toBeInTheDocument();
  expect(screen.getByText("生图")).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "取消任务" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "取消排队" })).not.toBeInTheDocument();
});

it("computes interval rates and pauses sampling while the document is hidden", async () => {
  vi.useFakeTimers();
  let clock = 0;
  let calls = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  mock.invoke.mockImplementation(async (command: string) => {
    if (command === "activity_subscribe") return 7;
    if (command === "activity_list") return pushed;
    if (command === "task_diagnostics_status") return diagnostics;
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
        children: emptyChildren,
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
    if (command === "activity_subscribe") return 7;
    if (command === "activity_list") return pushed;
    if (command === "task_diagnostics_status") return diagnostics;
    if (command === "task_resource_report")
      return {
        process: { cpuMs: 1500, workingSetBytes: 1048576, privateBytes: null, readBytes: 0, writeBytes: 0 },
        children: {
          count: 2,
          cpuMs: 1000,
          workingSetBytes: 2097152,
          privateBytes: 3145728,
          readBytes: 0,
          writeBytes: 0,
        },
        tasks: [],
      };
  });
  const view = render(<TaskCenter />);
  await act(async () => {
    await Promise.resolve();
  });
  const samples = () => mock.invoke.mock.calls.filter(([command]) => command === "task_resource_report").length;
  expect(samples()).toBe(0);
  act(() => screen.getByRole("button", { name: "任务资源管理器" }).click());
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText("应用资源用量")).toBeInTheDocument();
  expect(screen.getByText("1.50 秒")).toBeInTheDocument();
  expect(screen.getByText("2 个")).toBeInTheDocument();
  expect(screen.getByText("3.0 MiB")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(samples()).toBe(3);
  view.unmount();
  await vi.advanceTimersByTimeAsync(4000);
  expect(samples()).toBe(3);
});
it("labels service rows with the action the backend names, so tunnels say stop", async () => {
  mock.invoke.mockImplementation(async (command: string) => {
    if (command === "activity_subscribe") return 7;
    if (command === "activity_list") return pushed;
    if (command === "task_diagnostics_status") return diagnostics;
  });
  render(<TaskCenter />);
  await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("activity_subscribe", expect.anything(), undefined));
  push([
    activity({
      id: "service:pf-1",
      source: "service",
      title: "本地数据库",
      detail: "127.0.0.1:5432 → db.internal:5432 · prod",
      state: "running",
      startedAtMs: 1000,
      action: "停止",
    }),
  ]);
  // 服务不计入标题栏计数，所以按钮名里没有「1 项进行中」。
  await userEvent.click(screen.getByRole("button", { name: "任务资源管理器" }));
  expect(screen.getByText("服务")).toBeInTheDocument();
  expect(screen.getByText("本地数据库")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(mock.invoke).toHaveBeenCalledWith("activity_cancel", { id: "service:pf-1" }, undefined);
});
