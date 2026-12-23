import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";

afterEach(cleanup);

const items = ["first", "second"];

function TestCombobox({ onValueChange }: { onValueChange?: (value: string) => void }) {
  return (
    <Combobox
      itemToLabel={(value) => value}
      onValueChange={(next) => {
        if (typeof next === "string") onValueChange?.(next);
      }}
    >
      <ComboboxInput aria-label="测试选项" />
      <ComboboxContent>
        <ComboboxEmpty>没有匹配项</ComboboxEmpty>
        <ComboboxList>
          {items.map((item) => (
            <ComboboxItem key={item} value={item} label={item}>
              {item}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

it("uses empty-state-only vertical padding and keeps content padding around the list", async () => {
  const user = userEvent.setup();
  render(<TestCombobox />);
  const input = screen.getByRole("combobox", { name: "测试选项" });
  await user.click(input);

  const empty = screen.getByRole("status");
  expect(empty).not.toHaveAttribute("data-empty");
  expect(empty).toHaveClass("data-empty:py-6", "px-2", "text-center", "text-sm");
  expect(empty).not.toHaveClass("py-6");

  const list = screen.getByRole("listbox");
  expect(list).not.toHaveClass("p-1");
  expect(list.parentElement).toHaveClass("p-1");

  await user.type(input, "missing");
  await waitFor(() => expect(screen.getByRole("status")).toHaveAttribute("data-empty"));
  expect(await screen.findByText("没有匹配项")).toBeVisible();
});

it("removes the empty state when results match and still selects an option", async () => {
  const change = vi.fn();
  const user = userEvent.setup();
  render(<TestCombobox onValueChange={change} />);
  const input = screen.getByRole("combobox", { name: "测试选项" });
  await user.click(input);
  await user.type(input, "sec");

  expect(screen.queryByText("没有匹配项")).not.toBeInTheDocument();
  const empty = screen.getByRole("status");
  expect(empty).not.toHaveAttribute("data-empty");
  expect(empty).toBeEmptyDOMElement();

  fireEvent.keyDown(input, { key: "ArrowDown" });
  await user.keyboard("{Enter}");
  await waitFor(() => expect(change).toHaveBeenCalledWith("second"));
});
