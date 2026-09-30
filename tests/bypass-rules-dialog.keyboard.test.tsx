import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { BypassRulesDialogButton } from "@/components/proxy/BypassRulesDialog";
import type { BypassEntryDto } from "@/lib/tauri-commands";

afterEach(cleanup);

it("provides a keyboard-scrollable exclusion list and restores focus after closing", async () => {
  const user = userEvent.setup();
  const entries: BypassEntryDto[] = Array.from({ length: 24 }, (_, index) => ({
    pattern: index === 0 ? "<local>" : `service-${index}.internal.example`,
    comment: `规则说明 ${index + 1}`,
  }));
  render(<BypassRulesDialogButton title="本地代理" entries={entries} />);

  const trigger = screen.getByRole("button", { name: "查看 本地代理 的排除规则" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog");
  const listRegion = within(dialog).getByRole("region", { name: "排除规则列表，可键盘滚动" });

  expect(listRegion).toHaveAttribute("tabindex", "0");
  expect(listRegion).toHaveClass("focus-windows");
  const list = within(listRegion).getByRole("list");
  expect(within(list).getAllByRole("listitem")).toHaveLength(24);
  expect(list).toHaveTextContent("<local>（本地地址）");
  expect(list).toHaveTextContent("service-23.internal.example");

  listRegion.focus();
  expect(listRegion).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(await screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
