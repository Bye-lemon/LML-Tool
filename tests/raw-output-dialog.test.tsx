import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { RawOutputDialog } from "@/components/development/RawOutputDialog";

afterEach(cleanup);

it("lets keyboard users enter long evidence and returns focus after closing", async () => {
  const user = userEvent.setup();
  const output = Array.from({ length: 120 }, (_, index) => `证据行 ${index + 1}: retained raw output`).join("\n");
  render(<RawOutputDialog title="运行证据" output={output} />);
  const trigger = screen.getByRole("button", { name: "查看运行证据" });

  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "运行证据" });
  const region = within(dialog).getByRole("region", { name: "运行证据正文" });
  await waitFor(() => expect(region).toHaveFocus());
  expect(region).toHaveTextContent("证据行 120: retained raw output");

  await user.tab();
  expect(within(dialog).getByRole("button", { name: "关闭" })).toHaveFocus();
  await user.tab();
  expect(region).toHaveFocus();
  await user.keyboard("{Escape}");

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(trigger).toHaveFocus();
});

it("keeps an empty evidence message readable without a redundant keyboard stop", async () => {
  const user = userEvent.setup();
  render(<RawOutputDialog title="空运行证据" output="" />);
  await user.click(screen.getByRole("button", { name: "查看空运行证据" }));

  const dialog = screen.getByRole("dialog", { name: "空运行证据" });
  const region = within(dialog).getByRole("region", { name: "空运行证据正文" });
  expect(region).toHaveTextContent("管理器未返回内容。");
  expect(region).not.toHaveAttribute("tabindex");
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "关闭" })).toHaveFocus());
});
