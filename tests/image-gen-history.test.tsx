import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ImageGenHistory } from "@/components/image-gen/ImageGenHistory";
import type { QueuedImageTask } from "@/lib/image-gen-queue";

afterEach(cleanup);
const task: QueuedImageTask = {
  id: "task-0001",
  state: "succeeded",
  created_at: 1,
  started_at: 1,
  finished_at: 2,
  error: null,
  retry_of: null,
  request: {
    mode: "generate",
    request: {
      prompt: "Only in the flyout",
      service_id: "Private service",
      quality: "high",
      aspect_ratio: "16:9",
      count: 2,
    },
  },
  results: [{ path: "D:/history/0.png", output_format: "png", revised_prompt: null }],
};
function history(tasks = [task]) {
  const callbacks = {
    onRefresh: vi.fn(),
    onReuse: vi.fn(),
    onRetry: vi.fn(),
    onResults: vi.fn(),
    onCancel: vi.fn(),
    onDelete: vi.fn(),
  };
  render(<ImageGenHistory tasks={tasks} busy={false} error={null} {...callbacks} />);
  return callbacks;
}

it("opens prompt and parameters in the shared dialog without showing verbose content in the list", async () => {
  history();
  expect(screen.queryByText(task.request.request.prompt)).not.toBeInTheDocument();
  expect(screen.queryByText(task.request.request.service_id)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "查看提示词与参数" }));
  expect(await screen.findByRole("dialog", { name: "图片提示词" })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "完整提示词" })).toHaveValue(task.request.request.prompt);
  await userEvent.click(screen.getByText("生成参数"));
  expect(screen.getByText("Private service")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("offers deletion for finished tasks while active tasks can only be cancelled", async () => {
  const actions = history([
    task,
    { ...task, id: "task-0002", state: "running", results: [] },
    { ...task, id: "task-0003", state: "queued", results: [] },
  ]);
  expect(screen.getAllByRole("button", { name: "删除历史" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "删除历史" }));
  expect(actions.onDelete).toHaveBeenCalledWith(task);
  expect(screen.getAllByRole("button", { name: "取消排队" })).toHaveLength(1);
});

it("shows the running and waiting task counts independently", () => {
  history([
    task,
    { ...task, id: "running-1", state: "running", results: [] },
    { ...task, id: "running-2", state: "running", results: [] },
    { ...task, id: "queued-1", state: "queued", results: [] },
  ]);
  expect(screen.getByText("执行中 2 · 等待中 1")).toBeVisible();
});
