import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import ChunkingPage from "@/pages/nlp/ChunkingPage";
import { setNlpText } from "@/lib/nlp-workspace";
import type { TokenResult } from "@/types/nlp";
const mocks = vi.hoisted(() => ({ list: vi.fn(), encode: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ listTokenizers: mocks.list, encodeTokens: mocks.encode }));
beforeEach(() => {
  vi.clearAllMocks();
  setNlpText("old");
  mocks.list.mockResolvedValue([{ model: "test/model", algorithm: "BPE", bytes: 1, vocab_size: 10 }]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const result = (id: number, token: string): TokenResult => ({
  tokens: [{ id, token, special: false, start: 0, end: token.length }],
  decoded: token,
});
it("uses the cached tokenizer, disables normalization and rejects stale results", async () => {
  const pending: ((result: TokenResult) => void)[] = [];
  mocks.encode.mockImplementation(() => new Promise<TokenResult>((resolve) => pending.push(resolve)));
  render(<TextDiffPage />);
  fireEvent.change(screen.getByLabelText("文本 B"), { target: { value: "right" } });
  fireEvent.change(screen.getByLabelText("比较粒度"), { target: { value: "token" } });
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText("忽略空白")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("文本 A"), { target: { value: "new" } });
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledTimes(4));
  await act(async () => {
    pending[2](result(2, "new"));
    pending[3](result(3, "right"));
  });
  expect(screen.getByTitle("删除 · Token IDs: 2")).toHaveTextContent("new");
  await act(async () => {
    pending[0](result(1, "old"));
    pending[1](result(3, "right"));
  });
  expect(screen.queryByTitle("删除 · Token IDs: 1")).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("添加特殊 Token"));
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledWith("test/model", "new", true));
});
it("renders encode failure as a callout", async () => {
  mocks.encode.mockRejectedValue(new Error("model unavailable"));
  render(<TextDiffPage />);
  fireEvent.change(screen.getByLabelText("比较粒度"), { target: { value: "token" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("model unavailable");
});
it("re-tokenizes character chunks and labels actual counts separately from overlap", async () => {
  vi.useFakeTimers();
  setNlpText("abcdef");
  mocks.encode.mockImplementation(async (_model: string, text: string) => ({
    tokens: Array.from(text, (_char, index) => ({
      id: index,
      token: "x",
      special: false,
      start: index,
      end: index + 1,
    })),
    decoded: text,
  }));
  render(<ChunkingPage />);
  fireEvent.change(screen.getByLabelText("块大小"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("重叠量"), { target: { value: "1" } });
  fireEvent.click(screen.getByLabelText("逐块重新分词统计"));
  // Finish cache discovery before advancing the debounce, then drain the per-chunk promises.
  await act(async () => {});
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(screen.getByRole("button", { name: /块 1 · 3 字符.*3 单块 Token/ })).toBeInTheDocument();
  expect(mocks.encode).toHaveBeenCalledWith("test/model", "abc", false);
  expect(screen.getByTitle("[2, 3) · 与后块重叠")).toHaveTextContent("c");
});

it("does not attach a stale per-chunk count to a newly generated chunk", async () => {
  const pending: ((value: TokenResult) => void)[] = [];
  mocks.encode.mockImplementation(() => new Promise<TokenResult>((resolve) => pending.push(resolve)));
  render(<ChunkingPage />);
  fireEvent.click(screen.getByLabelText("逐块重新分词统计"));
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledWith("test/model", "old", false));
  fireEvent.change(screen.getByLabelText("切块输入文本"), { target: { value: "new text" } });
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledWith("test/model", "new text", false));
  await act(async () => pending[1](result(1, "new text")));
  expect(screen.getByRole("button", { name: /块 1 · 8 字符.*1 单块 Token/ })).toBeInTheDocument();
  await act(async () => pending[0]({ tokens: [], decoded: "old" }));
  expect(screen.getByRole("button", { name: /块 1 · 8 字符.*1 单块 Token/ })).toBeInTheDocument();
});
