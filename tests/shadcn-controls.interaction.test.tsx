import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Progress } from "@/components/ui/progress";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { LabModeTabs } from "@/components/layout/LabModeTabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

afterEach(cleanup);

it("keeps popover clicks from bubbling into a clickable parent", async () => {
  const parent = vi.fn();
  render(
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div onClick={parent}>
      <Popover defaultOpen>
        <PopoverTrigger>打开</PopoverTrigger>
        <PopoverContent>
          <button type="button">内部操作</button>
        </PopoverContent>
      </Popover>
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "内部操作" }));
  expect(parent).not.toHaveBeenCalled();
});

it("exposes fractional task progress and the original maximum to assistive technology", () => {
  const view = render(<Progress aria-label="任务进度" value={0.4} max={1} />);
  const progress = screen.getByRole("progressbar", { name: "任务进度" });
  const indicator = progress.querySelector('[data-slot="progress-indicator"]') as HTMLElement;
  expect(progress).toHaveAttribute("aria-valuenow", "0.4");
  expect(progress).toHaveAttribute("aria-valuemax", "1");
  expect(indicator).toHaveStyle({ width: "40%" });
  view.rerender(<Progress aria-label="任务进度" value={12} max={20} />);
  expect(progress).toHaveAttribute("aria-valuenow", "12");
  expect(indicator).toHaveStyle({ width: "60%" });
  view.rerender(<Progress aria-label="任务进度" value={null} />);
  expect(progress).not.toHaveAttribute("aria-valuenow");
  expect(progress).toHaveAttribute("data-indeterminate");
});

it("preserves empty selection, disabled options and change events in the Fluent popup", async () => {
  const change = vi.fn();
  render(
    <label>
      字体
      <NativeSelect defaultValue="" onChange={(event) => change(event.target.value)}>
        <NativeSelectOption value="">请选择</NativeSelectOption>
        <NativeSelectOption value="unavailable" disabled>
          不可用
        </NativeSelectOption>
        <NativeSelectOption value="font-path">已安装字体</NativeSelectOption>
      </NativeSelect>
    </label>,
  );
  const control = screen.getByRole("combobox", { name: "字体" });
  expect(control).toHaveTextContent("请选择");
  await userEvent.click(control);
  expect(screen.getByRole("option", { name: "不可用" })).toHaveAttribute("data-disabled");
  expect(change).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("option", { name: "已安装字体" }));
  expect(change).toHaveBeenLastCalledWith("font-path");
  await waitFor(() => expect(control).toHaveAttribute("aria-expanded", "false"));
  await userEvent.click(control);
  await userEvent.click(screen.getByRole("option", { name: "请选择" }));
  expect(change).toHaveBeenLastCalledWith("");
});

it("keeps numeric drafts until commit and supports slider keyboard steps and bounds", async () => {
  function Parameter() {
    const [value, setValue] = useState(0.5);
    return (
      <VisualParamRow label="阈值" hint="控制分割阈值" min={0} max={1} step={0.1} value={value} onChange={setValue} />
    );
  }
  render(<Parameter />);
  const number = screen.getByRole("spinbutton", { name: "阈值数值" });
  const slider = screen.getByRole("slider", { name: "阈值" });
  fireEvent.change(number, { target: { value: "0.76" } });
  expect((slider as HTMLInputElement).value).toBe("0.5");
  fireEvent.blur(number);
  expect(number).toHaveValue(0.8);
  expect((slider as HTMLInputElement).value).toBe("0.8");
  slider.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(number).toHaveValue(0.9);
  await userEvent.keyboard("{End}");
  expect(number).toHaveValue(1);
  fireEvent.change(number, { target: { value: "2" } });
  number.focus();
  fireEvent.keyDown(number, { key: "Enter" });
  expect(number).toHaveValue(1);
  expect(number).toHaveFocus();
  fireEvent.change(number, { target: { value: "" } });
  fireEvent.keyDown(number, { key: "Enter" });
  expect(number).toHaveValue(1);
  expect((slider as HTMLInputElement).value).toBe("1");
  expect(number).toHaveFocus();
  await userEvent.tab({ shift: true });
  expect(slider).toHaveFocus();
  number.focus();
  fireEvent.change(number, { target: { value: "" } });
  await userEvent.tab();
  expect(number).toHaveValue(1);
  expect((slider as HTMLInputElement).value).toBe("1");
});

it("supports radio arrow navigation and prevents clearing the required selection", async () => {
  function Modes() {
    const [value, setValue] = useState("a");
    return (
      <LabModeTabs
        label="实验模式"
        value={value}
        options={[
          { value: "a", label: "第一种" },
          { value: "b", label: "第二种" },
        ]}
        onChange={setValue}
      />
    );
  }
  render(<Modes />);
  const first = screen.getByRole("radio", { name: "第一种" });
  const second = screen.getByRole("radio", { name: "第二种" });
  const user = userEvent.setup();
  await user.click(first);
  expect(first).toHaveFocus();
  expect(first).toHaveAttribute("aria-checked", "true");
  await user.keyboard("{ArrowRight}");
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-checked", "true");
  await user.keyboard("{ArrowRight}");
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-checked", "true");
  await user.keyboard("{ArrowLeft}");
  expect(first).toHaveFocus();
  expect(first).toHaveAttribute("aria-checked", "true");
  await user.keyboard(" ");
  expect(first).toHaveAttribute("aria-checked", "true");
});

it("supports keyboard selection, Escape focus return, and native form reset", async () => {
  const user = userEvent.setup();
  const view = render(
    <form aria-label="筛选表单">
      <label htmlFor="filter-keyboard">筛选</label>
      <NativeSelect id="filter-keyboard" name="filter" defaultValue="">
        <option value="">全部</option>
        <optgroup label="状态">
          <option value="disabled" disabled>
            不可用
          </option>
          <option value="active">进行中</option>
        </optgroup>
      </NativeSelect>
      <button type="reset">重置</button>
    </form>,
  );
  const control = screen.getByRole("combobox", { name: "筛选" });
  control.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("listbox")).toBeVisible();
  await user.keyboard("{End}{Enter}");
  expect(control).toHaveTextContent("进行中");
  expect(new FormData(view.container.querySelector("form")!).get("filter")).toBe("active");
  await user.click(control);
  await user.keyboard("{Escape}");
  expect(control).toHaveFocus();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "重置" }));
  expect(control).toHaveTextContent("全部");
  expect(new FormData(view.container.querySelector("form")!).get("filter")).toBe("");
});

it("draws the checked radio dot as a shape instead of a font glyph", () => {
  render(
    <RadioGroup value="system" aria-label="主题">
      <RadioGroupItem value="system" aria-label="跟随系统" />
      <RadioGroupItem value="light" aria-label="浅色" />
    </RadioGroup>,
  );
  const checked = screen.getByRole("radio", { name: "跟随系统" });
  expect(checked).toHaveAttribute("aria-checked", "true");
  const indicator = checked.querySelector('[data-slot="radio-indicator"]');
  expect(indicator).not.toBeNull();
  expect(indicator?.querySelector(".fluent-icon")).toBeNull();
  expect(indicator?.firstElementChild?.className).toContain("rounded-full");
  expect(screen.getByRole("radio", { name: "浅色" }).querySelector('[data-slot="radio-indicator"]')).toBeNull();
});
