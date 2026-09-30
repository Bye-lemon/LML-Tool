import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import UnicodePage from "@/pages/nlp/UnicodePage";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import { setNlpText, transferNlpText } from "@/lib/nlp-workspace";

beforeEach(() => setNlpText("Ａe\u0301"));
afterEach(cleanup);

it("makes Unicode character details directly reachable for keyboard scrolling", () => {
  render(<UnicodePage />);
  const region = screen.getByRole("region", { name: "Unicode 字符明细，可键盘滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("focus-windows", "overflow-auto");
  expect(screen.getByRole("table", { name: "Unicode 字符明细" }).parentElement).toBe(region);
  region.focus();
  expect(region).toHaveFocus();
  fireEvent.change(formControl(screen.getByLabelText("搜索字符或码点")), { target: { value: "U+ZZZZ" } });
  expect(region).not.toHaveAttribute("tabindex");
});

it("keeps oversized input without displaying fabricated Unicode results", () => {
  render(<UnicodePage />);
  fireEvent.change(formControl(screen.getByLabelText("输入文本")), { target: { value: "a".repeat(64001) } });
  expect(screen.getByRole("alert")).toHaveTextContent("最多分析 64,000");
  expect(formControl(screen.getByLabelText("输入文本"))).toHaveValue("a".repeat(64001));
  expect(screen.queryByLabelText("规范化结果")).not.toBeInTheDocument();
  expect(screen.queryByText(/0 码点/)).not.toBeInTheDocument();
  expect(screen.queryByText("没有符合条件的字符。")).not.toBeInTheDocument();
});

it("receives an explicit transfer in input B without overwriting input A", () => {
  transferNlpText("Aé", "Unicode 检查", "/nlp/diff", "secondary");
  render(<TextDiffPage />);
  expect(formControl(screen.getByLabelText("文本 A"))).toHaveValue("Ａe\u0301");
  expect(formControl(screen.getByLabelText("文本 B"))).toHaveValue("Aé");
});

it("previews normalization without mutating shared input until apply", () => {
  render(<UnicodePage />);
  fireEvent.change(formControl(screen.getByLabelText("规范化形式")), { target: { value: "NFKC" } });
  expect(formControl(screen.getByLabelText("规范化结果"))).toHaveValue("Aé");
  expect(formControl(screen.getByLabelText("输入文本"))).toHaveValue("Ａe\u0301");
  fireEvent.click(screen.getByRole("button", { name: "应用到当前输入" }));
  expect(formControl(screen.getByLabelText("输入文本"))).toHaveValue("Aé");
});

it("compares emoji as complete graphemes and swaps the original inputs", () => {
  setNlpText("👨‍👩‍👧‍👦你好");
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "👋你好" } });
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "character" } });
  expect(screen.getByText("新增 1 字素簇")).toBeInTheDocument();
  expect(screen.getByText("删除 1 字素簇")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "交换两侧" }));
  expect(formControl(screen.getByLabelText("文本 A"))).toHaveValue("👋你好");
  expect(formControl(screen.getByLabelText("文本 B"))).toHaveValue("👨‍👩‍👧‍👦你好");
});
