import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import UnicodePage from "@/pages/nlp/UnicodePage";
import { inspectUnicode } from "@/lib/nlp-unicode";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { setNlpText } from "@/lib/nlp-workspace";

afterEach(cleanup);

it("locates an emoji with its complete UTF16 range and marks fullwidth forms", () => {
  setNlpText("Ａ👋\u200b");
  Element.prototype.scrollIntoView = vi.fn();
  render(<UnicodePage />);
  fireEvent.click(screen.getByRole("button", { name: "定位 U+1F44B，位置 1" }));
  const input = screen.getByLabelText("输入文本") as HTMLTextAreaElement;
  expect(input.selectionStart).toBe(1);
  expect(input.selectionEnd).toBe(3);
  expect(screen.getByLabelText("原文定位")).toHaveTextContent("[1, 3)");
  expect(inspectUnicode("Ａｱ").entries.map((e) => e.flags)).toEqual([["全角形式"], ["半角形式"]]);
});

it("retains malformed JSONL source", () => {
  const broken = parseTextCorpus("a.jsonl", '{"text":broken}');
  expect(broken.rows[0].raw).toBe('{"text":broken}');
});
