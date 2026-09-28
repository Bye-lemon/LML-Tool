import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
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
  fireEvent.change(formControl(screen.getByLabelText("文本 B")), { target: { value: "right" } });
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "token" } });
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledTimes(2));
  expect(formControl(screen.getByLabelText("忽略空白"))).toBeDisabled();
  fireEvent.change(formControl(screen.getByLabelText("文本 A")), { target: { value: "new" } });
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
  fireEvent.click(formControl(screen.getByLabelText("添加特殊 Token")));
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledWith("test/model", "new", true));
});
it("renders encode failure as a callout", async () => {
  mocks.encode.mockRejectedValue(new Error("model unavailable"));
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "token" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("model unavailable");
});

it("does not claim equality before a Tokenizer is available", async () => {
  mocks.list.mockResolvedValue([]);
  render(<TextDiffPage />);
  fireEvent.change(formControl(screen.getByLabelText("比较粒度")), { target: { value: "token" } });
  await waitFor(() => expect(mocks.list).toHaveBeenCalled());
  expect(screen.queryByText("当前比较设置下没有差异。")).not.toBeInTheDocument();
  expect(screen.queryByText("新增 0 Token")).not.toBeInTheDocument();
  expect(screen.getByText("选择已缓存的 Tokenizer 后查看比较结果。")).toBeInTheDocument();
});
