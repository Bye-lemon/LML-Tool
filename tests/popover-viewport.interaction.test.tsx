import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MaterialColorPicker } from "@/components/materials/MaterialColorPicker";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("constrains flyouts to their available viewport space without adding a tab stop", async () => {
  const user = userEvent.setup();
  render(
    <Popover>
      <PopoverTrigger>打开补充说明</PopoverTrigger>
      <PopoverContent aria-label="补充说明">
        <a href="#format">格式说明</a>
      </PopoverContent>
    </Popover>,
  );
  await user.click(screen.getByRole("button", { name: "打开补充说明" }));
  const dialog = screen.getByRole("dialog", { name: "补充说明" });
  expect(dialog).toHaveClass("max-h-[var(--radix-popover-content-available-height)]");
  expect(dialog).toHaveClass("max-w-[calc(100dvw-2rem)]", "overflow-y-auto", "overscroll-contain");
  expect(dialog).toHaveAttribute("tabindex", "-1");
  await user.tab();
  expect(screen.getByRole("link", { name: "格式说明" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "打开补充说明" })).toHaveFocus();
});

it("keeps the color picker validation, keyboard preview and close focus available", async () => {
  const user = userEvent.setup();
  const preview = vi.fn();
  const commit = vi.fn();
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  render(<MaterialColorPicker value="#0067c0" onPreview={preview} onCommit={commit} />);
  const trigger = screen.getByRole("button", { name: "图标颜色" });
  await user.click(trigger);
  expect(screen.getByRole("slider", { name: "饱和度与亮度" })).toHaveFocus();
  const input = screen.getByRole("textbox", { name: "十六进制颜色" });
  await user.clear(input);
  await user.type(input, "#zzzzzz{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("请输入 6 位十六进制颜色");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription("请输入 6 位十六进制颜色，例如 #0067C0。");
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  expect(scroll.mock.contexts.at(-1)).toBe(screen.getByRole("alert"));
  expect(input).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "应用" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(input).toHaveFocus();
  await user.clear(input);
  await user.type(input, "#abcdef{Enter}");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(preview).toHaveBeenLastCalledWith("#abcdef");
  expect(commit).toHaveBeenLastCalledWith("#abcdef");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
