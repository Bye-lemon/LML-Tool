import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RegexPage from "@/pages/nlp/RegexPage";
import { setNlpText } from "@/lib/nlp-workspace";
import { parseRegexStructure } from "@/lib/nlp-pattern-ast";
import { runRegexStructureWorker } from "@/lib/nlp-pattern-client";
import { getNlpResourceSnapshot, NlpResourceScope } from "@/lib/nlp-resources";

vi.mock("@/lib/nlp-pattern-client", () => ({ runRegexStructureWorker: vi.fn() }));
beforeEach(() => {
  vi.mocked(runRegexStructureWorker).mockImplementation(async (source, flags) => parseRegexStructure(source, flags));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
  const astNode = screen.getByRole("button", { name: /结构节点 捕获组 1 · token/ });
  expect(astNode).toHaveClass("fluent-svg-control");
  expect(astNode).toHaveAttribute("aria-pressed", "false");
  astNode.focus();
  fireEvent.keyDown(astNode, { key: "Enter" });
  expect(astNode).toHaveAttribute("aria-pressed", "true");
  expect(source.slice(input.selectionStart!, input.selectionEnd!)).toBe("(?<token>ab|cd)");
  fireEvent.click(screen.getByRole("radio", { name: "状态机 NFA" }));
  const transition = screen.getAllByRole("button", { name: /转移 q/ })[0];
  expect(transition).toHaveClass("fluent-svg-control");
  expect(transition).toHaveAttribute("aria-pressed", "false");
  transition.focus();
  fireEvent.keyDown(transition, { key: " " });
  expect(transition).toHaveAttribute("aria-pressed", "true");
  expect(getNlpResourceSnapshot().resources.some((resource) => resource.source === "正则 AST 结构")).toBe(true);
  fireEvent.change(input, { target: { value: "[" } });
  expect(screen.queryByRole("img", { name: "正则 AST 结构图" })).not.toBeInTheDocument();
  expect(getNlpResourceSnapshot().resources.some((resource) => resource.source === "正则 AST 结构")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "解析结构（不执行匹配）" }));
  await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  expect(screen.queryByRole("img", { name: "正则 AST 结构图" })).not.toBeInTheDocument();
});
