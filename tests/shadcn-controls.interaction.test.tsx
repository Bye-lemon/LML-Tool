import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Progress } from "@/components/ui/progress";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { LabModeTabs } from "@/components/layout/LabModeTabs";

afterEach(cleanup);

it("exposes fractional task progress and the original maximum to assistive technology", () => {
  const view = render(<Progress aria-label="任务进度" value={0.4} max={1} />);
  const progress = screen.getByRole("progressbar", { name: "任务进度" });
  expect(progress).toHaveAttribute("aria-valuenow", "0.4");
  expect(progress).toHaveAttribute("aria-valuemax", "1");
  expect(progress.firstElementChild).toHaveStyle({ transform: "translateX(-60%)" });
  view.rerender(<Progress aria-label="任务进度" value={12} max={20} />);
  expect(progress).toHaveAttribute("aria-valuenow", "12");
  expect(progress.firstElementChild).toHaveStyle({ transform: "translateX(-40%)" });
  view.rerender(<Progress aria-label="任务进度" value={null} />);
  expect(progress).not.toHaveAttribute("aria-valuenow");
  expect(progress).toHaveAttribute("data-state", "indeterminate");
});

it("preserves native empty selection, disabled options and form events", async () => {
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
  expect(control).toHaveValue("");
  await userEvent.selectOptions(control, "unavailable");
  expect(change).not.toHaveBeenCalled();
  await userEvent.selectOptions(control, "font-path");
  expect(change).toHaveBeenLastCalledWith("font-path");
  await userEvent.selectOptions(control, "");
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
  expect(slider).toHaveAttribute("aria-valuenow", "0.5");
  fireEvent.blur(number);
  expect(number).toHaveValue(0.8);
  expect(slider).toHaveAttribute("aria-valuenow", "0.8");
  slider.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(number).toHaveValue(0.9);
  await userEvent.keyboard("{End}");
  expect(number).toHaveValue(1);
  fireEvent.change(number, { target: { value: "2" } });
  fireEvent.keyDown(number, { key: "Enter" });
  expect(number).toHaveValue(1);
});

it("keeps a required mode selected when reactivated and supports roving keyboard focus", async () => {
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
  await userEvent.click(first);
  expect(first).toHaveAttribute("aria-checked", "true");
  await userEvent.keyboard("{ArrowRight} ");
  expect(screen.getByRole("radio", { name: "第二种" })).toHaveAttribute("aria-checked", "true");
});
