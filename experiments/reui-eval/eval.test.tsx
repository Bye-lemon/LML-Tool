import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "./main";
afterEach(cleanup);
function open(id: string) {
  location.hash = id;
  render(<App />);
  return within(screen.getByRole("region", { name: "ReUI 方案" }));
}
describe("ReUI isolated experiments", () => {
  it("filters changes the visible dataset and can clear all conditions", () => {
    const candidate = open("filters");
    expect(candidate.getByText("匹配 3 / 4 条")).toBeInTheDocument();
    fireEvent.click(candidate.getByRole("button", { name: "清空条件" }));
    expect(candidate.getByText("匹配 4 / 4 条")).toBeInTheDocument();
  });
  it("tree selects a real file and reports its stable identity", () => {
    const candidate = open("tree");
    fireEvent.click(candidate.getByText("tokenizer.json"));
    expect(candidate.getByText("已选：tokenizer.json")).toBeInTheDocument();
  });
  it("number field increments, preserves empty value and can be disabled", () => {
    const candidate = open("number");
    fireEvent.click(candidate.getByRole("button", { name: "增加并发数" }));
    expect(candidate.getByText(/当前值：5/)).toBeInTheDocument();
    const input = candidate.getByRole("textbox");
    fireEvent.change(input, { target: { value: "" } });
    expect(candidate.getByText(/当前值：空值/)).toBeInTheDocument();
    fireEvent.click(candidate.getByRole("checkbox"));
    expect(input).toBeDisabled();
  });
  it("stepper prevents advancing without field confirmation and allows return", () => {
    const candidate = open("stepper");
    fireEvent.click(candidate.getByRole("button", { name: "下一步" }));
    expect(candidate.getByRole("button", { name: "下一步" })).toBeDisabled();
    fireEvent.click(candidate.getByRole("checkbox"));
    fireEvent.click(candidate.getByRole("button", { name: "下一步" }));
    expect(candidate.getByText("当前步骤：3 / 3")).toBeInTheDocument();
    fireEvent.click(candidate.getByRole("button", { name: "上一步" }));
    expect(candidate.getByRole("checkbox")).toBeChecked();
  });
  it("autocomplete accepts a custom repository without claiming it exists", () => {
    const candidate = open("autocomplete");
    fireEvent.change(candidate.getByRole("combobox"), { target: { value: "local/custom-model" } });
    expect(candidate.getByText("自定义输入，尚未验证仓库是否存在")).toBeInTheDocument();
    expect(candidate.getByText(/当前输入：local\/custom-model/)).toBeInTheDocument();
  });
  it("sorting changes order and reset restores the initial state", () => {
    const candidate = open("sortable");
    fireEvent.click(candidate.getByRole("button", { name: "模型仓库上移" }));
    expect(candidate.getByText("顺序：模型仓库 → Agent 分析 → 分词实验室 → 端口监控")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重置本页" }));
    expect(
      within(screen.getByRole("region", { name: "ReUI 方案" })).getByText(
        "顺序：Agent 分析 → 模型仓库 → 分词实验室 → 端口监控",
      ),
    ).toBeInTheDocument();
  });
});
