import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

afterEach(cleanup);

it("blocks close, Escape and outside dismissal while busy, then permits closing", async () => {
  const change = vi.fn();
  const view = (busy: boolean) => (
    <Dialog open busy={busy} onOpenChange={change}>
      <DialogContent>
        <DialogTitle>处理中</DialogTitle>
        <DialogDescription>等待操作结果</DialogDescription>
      </DialogContent>
    </Dialog>
  );
  const { rerender } = render(view(true));
  expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await userEvent.keyboard("{Escape}");
  fireEvent.pointerDown(document.body);
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  rerender(view(false));
  await userEvent.keyboard("{Escape}");
  expect(change).toHaveBeenCalledWith(false);
});
