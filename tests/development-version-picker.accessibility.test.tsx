import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { VersionPicker } from "@/components/development/VersionPicker";

afterEach(cleanup);

it("names the version table and announces filtered results while preserving single selection", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(
    <VersionPicker
      value="1.2.3"
      onSelect={onSelect}
      output="manager output"
      rows={[
        { version: "1.2.3", installed: true, default: true, active: true, statusLabel: "当前使用" },
        { version: "2.0.0-beta.1", installed: false, default: false, active: false, statusLabel: "可用" },
        { version: "2.0.0", installed: false, default: false, active: false, statusLabel: "可用" },
      ]}
    />,
  );

  const table = screen.getByRole("table", { name: "可选工具版本" });
  const scrollRegion = screen.getByRole("region", { name: "可选工具版本列表，可键盘滚动" });
  expect(scrollRegion).toHaveAttribute("tabindex", "0");
  expect(scrollRegion).toHaveClass("focus-windows");
  expect(within(scrollRegion).getByRole("table", { name: "可选工具版本" })).toBe(table);
  expect(within(table).getAllByRole("columnheader")).toHaveLength(3);
  expect(within(table).getAllByRole("rowheader")).toHaveLength(3);
  expect(within(table).getByRole("button", { name: "选择版本 1.2.3" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent("显示 3 / 3 个版本");

  await user.type(screen.getByRole("textbox", { name: "筛选版本" }), "beta");
  expect(screen.getByRole("status")).toHaveTextContent("显示 1 / 3 个版本");
  expect(within(table).getByRole("rowheader", { name: "2.0.0-beta.1" })).toBeInTheDocument();
  expect(within(table).queryByRole("rowheader", { name: "2.0.0" })).not.toBeInTheDocument();

  await user.click(within(table).getByRole("button", { name: "选择版本 2.0.0-beta.1" }));
  expect(onSelect).toHaveBeenCalledWith("2.0.0-beta.1");
});
