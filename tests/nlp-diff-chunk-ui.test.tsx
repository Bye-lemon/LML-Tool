import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyPatch } from "diff";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import { setNlpText } from "@/lib/nlp-workspace";

const commands = vi.hoisted(() => ({ listTokenizers: vi.fn(), encodeTokens: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => commands);
beforeEach(() => {
  setNlpText("  HELLO \n👋");
  commands.listTokenizers.mockResolvedValue([]);
});
afterEach(cleanup);

it("keeps the actual original in split view while ignoring formatting and supports visible whitespace", () => {
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "hello👋" } });
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "character" } });
  fireEvent.click(formControl(screen.getByLabelText("忽略空白")));
  fireEvent.click(formControl(screen.getByLabelText("忽略大小写")));
  fireEvent.click(screen.getByRole("button", { name: "分栏" }));
  expect(formControl(screen.getByLabelText("原文片段 1")).textContent).toBe("  HELLO \n👋");
  expect(formControl(screen.getByLabelText("修改后片段 1")).textContent).toBe("hello👋");
  fireEvent.click(formControl(screen.getByLabelText("显示空白符")));
  expect(formControl(screen.getByLabelText("原文片段 1")).textContent).toBe("··HELLO·↵\n👋");
  fireEvent.click(formControl(screen.getByLabelText("仅看变化")));
  expect(screen.getByText("当前比较设置下没有差异。")).toBeInTheDocument();
});

it("copies an exact applicable patch regardless of comparison display options", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "hello👋" } });
  fireEvent.click(formControl(screen.getByLabelText("忽略空白")));
  fireEvent.click(formControl(screen.getByLabelText("忽略大小写")));
  fireEvent.click(screen.getByRole("button", { name: "复制 Patch" }));
  await screen.findByText("已复制原始文本的 Unified Patch。");
  expect(applyPatch("  HELLO \n👋", writeText.mock.calls[0][0])).toBe("hello👋");
});

it("navigates among user entered grouped changes", () => {
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("文本 A")), { target: { value: "请回答。" } });
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), {
    target: { value: "请在 100 字内回答。遇到未知问题时说明不确定" },
  });
  expect((formControl(screen.getByLabelText("文本 B")) as HTMLTextAreaElement).value).toContain("100 字");
  fireEvent.click(screen.getByRole("button", { name: "下一处变更" }));
  expect(screen.getByText("1 / 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "分栏" }));
  expect(
    within(formControl(screen.getByLabelText("文本差异结果"))).getByText(/遇到未知问题时说明不确定/),
  ).toBeInTheDocument();
});
