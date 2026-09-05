import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RegexPage from "@/pages/nlp/RegexPage";
import { setNlpText } from "@/lib/nlp-workspace";
import { runPatternMatching, type PatternResult } from "@/lib/nlp-pattern";
import { parseRegexStructure } from "@/lib/nlp-pattern-ast";
import { runPatternWorker, runRegexStructureWorker } from "@/lib/nlp-pattern-client";
import { getNlpResourceSnapshot, NlpResourceScope } from "@/lib/nlp-resources";

vi.mock("@/lib/nlp-pattern-client", () => ({ runPatternWorker: vi.fn(), runRegexStructureWorker: vi.fn() }));
beforeEach(() => {
  vi.mocked(runPatternWorker).mockImplementation(async (request) => runPatternMatching(request));
  vi.mocked(runRegexStructureWorker).mockImplementation(async (source, flags) => parseRegexStructure(source, flags));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("runs a multi-pattern experiment, locates overlaps and invalidates the report after policy changes", async () => {
  setNlpText("ushers");
  render(
    <NlpResourceScope path="/nlp/regex">
      <RegexPage />
    </NlpResourceScope>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Aho–Corasick · 多模式/ }));
  fireEvent.change(screen.getByLabelText("模式集合"), { target: { value: "he\nshe\nhers" } });
  fireEvent.click(screen.getByRole("button", { name: "运行匹配实验" }));
  await waitFor(() => expect(screen.getByText("p2 · 行 1 · [1, 4)")).toBeInTheDocument());
  fireEvent.click(screen.getByText("p2 · 行 1 · [1, 4)"));
  const input = screen.getByLabelText("测试文本") as HTMLTextAreaElement;
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4]);
  expect(screen.getByRole("button", { name: "导出可复现实验 JSON（含原文）" })).toBeInTheDocument();
  const report = getNlpResourceSnapshot().resources.find((resource) => resource.source === "模式匹配实验报告");
  expect(JSON.parse(report!.getText()).request.text).toBe("ushers");
  fireEvent.change(screen.getByLabelText("重叠策略"), { target: { value: "leftmost-longest" } });
  expect(screen.queryByText("匹配报告")).not.toBeInTheDocument();
  expect(getNlpResourceSnapshot().resources.some((resource) => resource.source === "模式匹配实验报告")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /KMP · 单模式/ }));
  expect(screen.getByLabelText("单个字面量模式")).toHaveValue("he\nshe\nhers");
});

it("ignores an obsolete matcher result even if a worker resolves after cancellation", async () => {
  setNlpText("aa");
  let resolve!: (result: PatternResult) => void;
  vi.mocked(runPatternWorker).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render(<RegexPage />);
  fireEvent.click(screen.getByRole("button", { name: /Aho–Corasick · 多模式/ }));
  fireEvent.change(screen.getByLabelText("模式集合"), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "运行匹配实验" }));
  const original = vi.mocked(runPatternWorker).mock.calls.at(-1)![0];
  fireEvent.change(screen.getByLabelText("模式集合"), { target: { value: "b" } });
  await act(async () => resolve(runPatternMatching(original)));
  expect(screen.queryByText("匹配报告")).not.toBeInTheDocument();
});

it("renders a real AST and maps the chosen capture node back to the expression input", async () => {
  setNlpText("abab");
  render(
    <NlpResourceScope path="/nlp/regex">
      <RegexPage />
    </NlpResourceScope>,
  );
  const source = "(?<token>ab|cd)+";
  const input = screen.getByLabelText("正则表达式（不含 / 分隔符）") as HTMLInputElement;
  fireEvent.change(input, { target: { value: source } });
  fireEvent.click(screen.getByRole("button", { name: "解析结构（不执行匹配）" }));
  await waitFor(() => expect(screen.getByRole("img", { name: "正则 AST 结构图" })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: /结构节点 捕获组 1 · token/ }));
  expect(source.slice(input.selectionStart!, input.selectionEnd!)).toBe("(?<token>ab|cd)");
  expect(getNlpResourceSnapshot().resources.some((resource) => resource.source === "正则 AST 结构")).toBe(true);
  fireEvent.change(input, { target: { value: "[" } });
  expect(screen.queryByRole("img", { name: "正则 AST 结构图" })).not.toBeInTheDocument();
  expect(getNlpResourceSnapshot().resources.some((resource) => resource.source === "正则 AST 结构")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "解析结构（不执行匹配）" }));
  await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  expect(screen.queryByRole("img", { name: "正则 AST 结构图" })).not.toBeInTheDocument();
});
