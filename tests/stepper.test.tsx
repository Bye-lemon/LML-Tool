import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Stepper,
  StepperContent,
  StepperIndicator,
  StepperItem,
  StepperList,
  StepperTitle,
  StepperTrigger,
} from "@/components/ui/stepper";

afterEach(cleanup);

const STEPS = ["准备数据", "选择分析", "计算与结果"];

function Harness({ mode = "manual" }: { mode?: "manual" | "automatic" }) {
  const [value, setValue] = React.useState("1");
  const [ready, setReady] = React.useState(false);
  return (
    <>
      <button onClick={() => setReady(true)}>模拟导入完成</button>
      <Stepper value={value} onValueChange={setValue} activationMode={mode}>
        <StepperList aria-label="数据集步骤">
          {STEPS.map((label, index) => (
            <StepperItem key={label} value={String(index + 1)} disabled={index > 0 && !ready}>
              <StepperTrigger disabled={index > 0 && !ready}>
                <StepperIndicator />
                <StepperTitle>{label}</StepperTitle>
              </StepperTrigger>
            </StepperItem>
          ))}
        </StepperList>
        <StepperContent value="1">第一步内容</StepperContent>
        <StepperContent value="2">第二步内容</StepperContent>
        <StepperContent value="3" forceMount hidden={value !== "3"}>
          第三步内容
        </StepperContent>
      </Stepper>
      <output aria-label="当前步骤">{value}</output>
    </>
  );
}

function tab(name: string) {
  return screen.getByRole("tab", { name: new RegExp(name) });
}

function currentStep() {
  return screen.getByLabelText("当前步骤").textContent;
}

describe("Stepper 行为", () => {
  it("manual 模式下焦点移动不切换步骤，回车才切换", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "模拟导入完成" }));

    fireEvent.focus(tab("选择分析"));
    expect(currentStep()).toBe("1");

    fireEvent.keyDown(tab("选择分析"), { key: "Enter" });
    expect(currentStep()).toBe("2");
    expect(screen.getByText("第二步内容")).toBeVisible();
    expect(tab("准备数据")).toHaveAttribute("data-state", "completed");
  });

  it("点击切换步骤，面板随之挂载与卸载", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "模拟导入完成" }));

    fireEvent.click(tab("计算与结果"));
    expect(currentStep()).toBe("3");
    expect(screen.getByText("第三步内容")).toBeVisible();
    expect(screen.queryByText("第一步内容")).toBeNull();
  });

  it("未就绪的步骤不可点选，也不进入 tab 序列", () => {
    render(<Harness />);

    const blocked = tab("选择分析");
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveAttribute("tabindex", "-1");
    fireEvent.click(blocked);
    fireEvent.keyDown(blocked, { key: "Enter" });
    expect(currentStep()).toBe("1");
  });

  it("方向键在可用步骤之间移动焦点，跳过禁用项", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "模拟导入完成" }));

    fireEvent.focus(tab("准备数据"));
    fireEvent.keyDown(tab("准备数据"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab("选择分析"));
    expect(currentStep()).toBe("1");

    fireEvent.keyDown(tab("选择分析"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab("计算与结果"));

    fireEvent.keyDown(tab("计算与结果"), { key: "Home" });
    expect(document.activeElement).toBe(tab("准备数据"));
  });

  it("automatic 模式随焦点直接切换步骤", () => {
    render(<Harness mode="automatic" />);
    fireEvent.click(screen.getByRole("button", { name: "模拟导入完成" }));

    fireEvent.focus(tab("选择分析"));
    expect(currentStep()).toBe("2");
    expect(screen.getByText("第二步内容")).toBeVisible();
  });

  it("强制挂载的面板在未激活时保持隐藏", () => {
    render(<Harness />);
    expect(screen.getByText("第三步内容")).not.toBeVisible();
  });
});
