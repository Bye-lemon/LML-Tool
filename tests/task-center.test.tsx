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
  await userEvent.click(screen.getByRole("button", { name: "后台计算任务，1 项进行中" }));
  expect(screen.getByText("等待计算资源")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消任务" }));
  expect(mock.invoke).toHaveBeenCalledWith("task_cancel", { id: 8 });
  act(() => mock.channel?.onmessage([{ ...task, state: "cancel_requested" }]));
  expect(screen.getByRole("button", { name: "取消任务" })).toBeDisabled();
  view.unmount();
  expect(mock.invoke).toHaveBeenCalledWith("task_unsubscribe", { subscription: 7 });
});
