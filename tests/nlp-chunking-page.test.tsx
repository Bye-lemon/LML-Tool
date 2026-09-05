import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChunkingPage from "@/pages/nlp/ChunkingPage";
import { setNlpText } from "@/lib/nlp-workspace";
import type { TokenResult } from "@/types/nlp";

const mocks = vi.hoisted(() => ({ list: vi.fn(), encode: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ listTokenizers: mocks.list, encodeTokens: mocks.encode }));
beforeEach(() => {
  vi.clearAllMocks();
  setNlpText("abcdef");
  mocks.list.mockResolvedValue([{ model: "test/model", algorithm: "BPE", bytes: 10, vocab_size: 10 }]);
  mocks.encode.mockResolvedValue({ tokens: [], decoded: "" });
});
afterEach(cleanup);
function mount() {
  return render(
    <MemoryRouter>
      <ChunkingPage />
    </MemoryRouter>,
  );
}

it("validates overlap and renders actual chunks without inline sharing controls", async () => {
  mount();
  fireEvent.change(screen.getByLabelText("块大小"), { target: { value: "3" } });
  await screen.findByText(/重叠量必须是大于等于/);
  expect(screen.getByRole("button", { name: "导出 JSONL" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("重叠量"), { target: { value: "1" } });
  await screen.findByText("切块结果（3）");
  expect(screen.getByRole("button", { name: /块 1 · 3 字符/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByLabelText("将文本切块结果发送到")).not.toBeInTheDocument();
  expect(mocks.encode).not.toHaveBeenCalled();
});

it("ignores stale token requests after the source changes", async () => {
  const pending: ((value: TokenResult) => void)[] = [];
  mocks.encode.mockImplementation(() => new Promise<TokenResult>((resolve) => pending.push(resolve)));
  mount();
  fireEvent.change(screen.getByLabelText("切块方式"), { target: { value: "tokens" } });
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledWith("test/model", "abcdef", false));
  fireEvent.change(screen.getByLabelText("切块输入文本"), { target: { value: "new" } });
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledWith("test/model", "new", false));
  await act(async () =>
    pending[1]({ tokens: [{ id: 1, token: "new", start: 0, end: 3, special: false }], decoded: "new" }),
  );
  await screen.findByText("切块结果（1）");
  await act(async () =>
    pending[0]({ tokens: [{ id: 1, token: "abcdef", start: 0, end: 6, special: false }], decoded: "abcdef" }),
  );
  expect(screen.getByRole("button", { name: /块 1 · 3 字符 · 1 原文 Token/ })).toBeInTheDocument();
  expect(screen.queryByText("无法切块")).not.toBeInTheDocument();
});
