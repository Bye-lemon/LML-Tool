import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyPatch } from "diff";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import ChunkingPage from "@/pages/nlp/ChunkingPage";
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
  fireEvent.change(screen.getByLabelText("文本 B"), { target: { value: "hello👋" } });
  fireEvent.change(screen.getByLabelText("比较粒度"), { target: { value: "character" } });
  fireEvent.click(screen.getByLabelText("忽略空白"));
  fireEvent.click(screen.getByLabelText("忽略大小写"));
  fireEvent.click(screen.getByRole("button", { name: "分栏" }));
  expect(screen.getByLabelText("原文片段 1").textContent).toBe("  HELLO \n👋");
  expect(screen.getByLabelText("修改后片段 1").textContent).toBe("hello👋");
  fireEvent.click(screen.getByLabelText("显示空白符"));
  expect(screen.getByLabelText("原文片段 1").textContent).toBe("··HELLO·↵\n👋");
  fireEvent.click(screen.getByLabelText("仅看变化"));
  expect(screen.getByText("当前比较设置下没有差异。")).toBeInTheDocument();
});

it("copies an exact applicable patch regardless of comparison display options", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  render(<TextDiffPage />);
  fireEvent.change(screen.getByLabelText("文本 B"), { target: { value: "hello👋" } });
  fireEvent.click(screen.getByLabelText("忽略空白"));
  fireEvent.click(screen.getByLabelText("忽略大小写"));
  fireEvent.click(screen.getByRole("button", { name: "复制 Patch" }));
  await screen.findByText("已复制原始文本的 Unified Patch。");
  expect(applyPatch("  HELLO \n👋", writeText.mock.calls[0][0])).toBe("hello👋");
});

it("loads realistic diff examples and navigates among grouped changes", () => {
  render(<TextDiffPage />);
  fireEvent.click(screen.getByRole("button", { name: "Prompt 调整" }));
  expect((screen.getByLabelText("文本 B") as HTMLTextAreaElement).value).toContain("100 字");
  fireEvent.click(screen.getByRole("button", { name: "下一处变更" }));
  expect(screen.getByText("1 / 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "分栏" }));
  expect(within(screen.getByLabelText("文本差异结果")).getByText(/遇到未知问题时说明不确定/)).toBeInTheDocument();
});

it("applies chunk presets, summarizes repetition and navigates the overview", async () => {
  setNlpText("abcdef");
  render(<ChunkingPage />);
  fireEvent.click(screen.getByRole("button", { name: /文档检索/ }));
  expect(screen.getByLabelText("切块方式")).toHaveValue("recursive");
  expect(screen.getByLabelText("块大小")).toHaveValue(800);
  expect(screen.getByLabelText("重叠量")).toHaveValue(120);
  fireEvent.change(screen.getByLabelText("块大小"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("重叠量"), { target: { value: "1" } });
  await waitFor(() => expect(screen.getByText("25.0%")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "定位块 2" }));
  expect(screen.getByRole("button", { name: /块 2 · 3 字符/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("块 2 · 原文高亮")).toBeInTheDocument();
  expect(screen.getByLabelText("只看当前块及前后 80 个字符")).toBeChecked();
});
