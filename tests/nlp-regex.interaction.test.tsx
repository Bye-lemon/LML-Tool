import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import RegexPage from "@/pages/nlp/RegexPage";
import { setNlpText } from "@/lib/nlp-workspace";
import { extractRegex } from "@/lib/nlp-regex";
import { runRegexWorker } from "@/lib/nlp-regex-client";
vi.mock("@/lib/nlp-regex-client", () => ({ runRegexWorker: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("selects exact named capture offsets and clears stale results when input changes", async () => {
  setNlpText("date: 2026-09-05");
  vi.mocked(runRegexWorker).mockImplementation(async (request) => extractRegex(request));
  render(<RegexPage />);
  fireEvent.change(screen.getByLabelText("正则表达式（不含 / 分隔符）"), {
    target: { value: "(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})" },
  });
  fireEvent.click(screen.getByRole("button", { name: "运行提取" }));
  await waitFor(() => expect(screen.getByRole("button", { name: '组 year: "2026"' })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: '组 year: "2026"' }));
  const input = screen.getByLabelText("输入文本") as HTMLTextAreaElement;
  expect([input.selectionStart, input.selectionEnd]).toEqual([6, 10]);
  expect(document.querySelector("mark")).toHaveTextContent("2026");
  fireEvent.change(input, { target: { value: "new" } });
  expect(screen.queryByRole("button", { name: "导出 JSONL" })).not.toBeInTheDocument();
});
it("displays worker errors in the standard callout", async () => {
  setNlpText("aaaaa");
  vi.mocked(runRegexWorker).mockRejectedValue(new Error("正则执行超过 2 秒"));
  render(<RegexPage />);
  fireEvent.change(screen.getByLabelText("正则表达式（不含 / 分隔符）"), {
    target: { value: "(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})" },
  });
  fireEvent.click(screen.getByRole("button", { name: "运行提取" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("正则执行超过 2 秒"));
});
it("previews named substitutions before applying, supports undo, and clears stale output", async () => {
  setNlpText("date: 2026-09-05");
  vi.mocked(runRegexWorker).mockImplementation(async (request) => extractRegex(request));
  render(<RegexPage />);
  fireEvent.change(screen.getByLabelText("正则表达式（不含 / 分隔符）"), {
    target: { value: "(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})" },
  });
  fireEvent.click(screen.getByRole("button", { name: "替换预览" }));
  fireEvent.change(screen.getByLabelText("替换模板"), { target: { value: "$<year>/$<month>/$<day>" } });
  fireEvent.click(screen.getByRole("button", { name: "运行替换预览" }));
  await waitFor(() => expect(screen.getByLabelText("替换结果")).toHaveValue("date: 2026/09/05"));
  expect(screen.getByLabelText("输入文本")).toHaveValue("date: 2026-09-05");
  fireEvent.change(screen.getByLabelText("替换模板"), { target: { value: "$<year>" } });
  expect(screen.queryByLabelText("替换结果")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "运行替换预览" }));
  await waitFor(() => expect(screen.getByLabelText("替换结果")).toHaveValue("date: 2026"));
  fireEvent.click(screen.getByRole("button", { name: "应用到当前输入" }));
  expect(screen.getByLabelText("输入文本")).toHaveValue("date: 2026");
  fireEvent.click(screen.getByRole("button", { name: "撤销文本修改" }));
  expect(screen.getByLabelText("输入文本")).toHaveValue("date: 2026-09-05");
});
