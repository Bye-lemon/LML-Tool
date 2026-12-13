import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ImageGenGallery } from "@/components/image-gen/ImageGenGallery";
import { ImageGenTaskDetails } from "@/components/image-gen/ImageGenTaskDetails";
import { STATE_COPY } from "@/lib/state-copy";
import type { QueuedImageTask } from "@/lib/image-gen-queue";

const mocks = vi.hoisted(() => ({ list: vi.fn(), set: vi.fn(), thumbnail: vi.fn(), copy: vi.fn() }));
vi.mock("@/lib/image-gen-queue", () => ({
  listImageGenFavorites: mocks.list,
  setImageGenFavorite: mocks.set,
  readImageGenThumbnail: mocks.thumbnail,
}));
vi.mock("@/lib/feedback", () => ({ copyTextToClipboard: mocks.copy }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([]);
  mocks.set.mockResolvedValue(undefined);
  mocks.thumbnail.mockResolvedValue("data:image/png;base64,AAAA");
});
afterEach(cleanup);
const longPrompt = "很长的提示词\n".repeat(10000);
function task(count = 2): QueuedImageTask {
  return {
    id: "task-0001",
    state: "succeeded",
    created_at: 1,
    started_at: 1,
    finished_at: 2,
    error: null,
    retry_of: null,
    request: {
      mode: "generate",
      request: { service_id: "service", prompt: longPrompt, quality: "auto", aspect_ratio: "auto", count: 2 },
    },
    results: Array.from({ length: count }, (_, i) => ({
      path: `D:/history/${i}.png`,
      output_format: "png",
      revised_prompt: "adjusted".repeat(10000),
    })),
  };
}

it("preserves paging focus at either end of the generated image gallery", async () => {
  render(<ImageGenGallery tasks={[task(25)]} busy={false} onView={vi.fn()} onDelete={vi.fn()} />);
  await waitFor(() => expect(screen.getAllByRole("button", { name: "收藏图片" })[0]).toBeEnabled());
  const next = screen.getByRole("button", { name: "下一页图片" });
  next.focus();
  fireEvent.click(next);
  const previous = screen.getByRole("button", { name: "上一页图片" });
  expect(screen.getAllByRole("article")).toHaveLength(1);
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  expect(screen.getAllByRole("article")).toHaveLength(24);
  await waitFor(() => expect(next).toHaveFocus());
});

it("favorites individual results and shows full prompts only in a bounded modal", async () => {
  const record = task();
  const onView = vi.fn();
  const onDelete = vi.fn();
  render(<ImageGenGallery tasks={[record]} busy={false} onView={onView} onDelete={onDelete} />);
  await waitFor(() => expect(screen.getAllByRole("button", { name: "收藏图片" })[0]).toBeEnabled());
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  await userEvent.click(screen.getAllByRole("button", { name: "收藏图片" })[1]);
  await waitFor(() => expect(mocks.set).toHaveBeenCalledWith(record.id, record.results[1].path, true));
  await userEvent.click(screen.getByRole("button", { name: "收藏" }));
  expect(screen.getAllByRole("article")).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "查看提示词与参数" }));
  expect(screen.getByRole("textbox", { name: "完整提示词" })).toHaveValue(longPrompt);
  await userEvent.click(screen.getByRole("button", { name: "复制全文" }));
  expect(mocks.copy).toHaveBeenLastCalledWith(longPrompt);
  await userEvent.click(screen.getByRole("button", { name: "调整后提示词" }));
  expect(screen.getByRole("textbox", { name: "完整调整后提示词" })).toHaveValue(record.results[1].revised_prompt);
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "查看结果图片 2" }));
  expect(onView).toHaveBeenCalledWith(record, 1);
  await userEvent.click(screen.getByRole("button", { name: "取消收藏" }));
  expect((await screen.findAllByText(STATE_COPY.empty.title)).length).toBeGreaterThan(0);
});

it("does not optimistically lose favorites after a write failure", async () => {
  mocks.list.mockResolvedValue(["D:/history/0.png"]);
  mocks.set.mockRejectedValue(new Error("database locked"));
  render(<ImageGenGallery tasks={[task()]} busy={false} onView={vi.fn()} onDelete={vi.fn()} />);
  await userEvent.click(await screen.findByRole("button", { name: "取消收藏" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("database locked");
  expect(screen.getByRole("button", { name: "取消收藏" })).toHaveAttribute("aria-pressed", "true");
});

it("paginates output tiles instead of mounting the whole history", async () => {
  render(<ImageGenGallery tasks={[task(30)]} busy={false} onView={vi.fn()} onDelete={vi.fn()} />);
  expect(screen.getAllByRole("article")).toHaveLength(24);
  await userEvent.click(screen.getByRole("button", { name: "下一页图片" }));
  expect(screen.getAllByRole("article")).toHaveLength(6);
});

it("opens the full long history prompt directly in a bounded dialog", async () => {
  render(<ImageGenTaskDetails task={task()} />);
  await userEvent.click(screen.getByRole("button", { name: "查看提示词与参数" }));
  expect(await screen.findByRole("dialog", { name: "图片提示词" })).toHaveClass("overflow-hidden");
  expect(screen.getByRole("textbox", { name: "完整提示词" })).toHaveValue(longPrompt);
  expect(screen.getByRole("textbox", { name: "完整提示词" })).toHaveClass("overflow-y-auto");
});
