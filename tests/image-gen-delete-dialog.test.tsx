import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ImageGenDeleteDialog } from "@/components/image-gen/ImageGenDeleteDialog";
import type { ImageDeletePlan } from "@/lib/image-gen-queue";

const plan: ImageDeletePlan = {
  id: "task-1",
  result_path: "C:\\output\\result-1.png",
  remove_history: true,
  image_count: 2,
  files: [
    { path: "C:\\input\\prompt-image.png", bytes: 512 },
    { path: "C:\\output\\result-1.png", bytes: 1024 },
    { path: "C:\\output\\result-2.png", bytes: 2048 },
  ],
  revision: "revision-1",
};

afterEach(cleanup);

it("provides keyboard access to every file in the deletion impact preview", () => {
  render(<ImageGenDeleteDialog plan={plan} busy={false} onCancel={vi.fn()} onConfirm={vi.fn()} />);
  const dialog = screen.getByRole("alertdialog");
  const fileList = within(dialog).getByRole("region", { name: "将删除的本地文件，可键盘滚动" });

  expect(fileList).toHaveAttribute("tabindex", "0");
  expect(fileList).toHaveClass("focus-windows");
  expect(within(fileList).getByRole("list")).toHaveTextContent("C:\\input\\prompt-image.png");
  expect(within(fileList).getByRole("list")).toHaveTextContent("C:\\output\\result-1.png");
  expect(within(fileList).getByRole("list")).toHaveTextContent("C:\\output\\result-2.png");

  fileList.focus();
  expect(fileList).toHaveFocus();
});

it("only invokes deletion after explicit confirmation, not cancellation", () => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<ImageGenDeleteDialog plan={plan} busy={false} onCancel={onCancel} onConfirm={onConfirm} />);

  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
  expect(onConfirm).toHaveBeenCalledOnce();
});
