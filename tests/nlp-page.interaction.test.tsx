import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
let TokenizerManagerPage: (typeof import("@/pages/nlp/TokenizerManagerPage"))["default"];
let NlpPage: (typeof import("@/pages/NlpPage"))["default"];

const mocks = vi.hoisted(() => ({ list: vi.fn(), load: vi.fn(), encode: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({
  getTokenizerDownloadProgress: async () => ({
    model: "org/model",
    source: "huggingface",
    phase: "downloading",
    downloaded: 50,
    total: 100,
  }),
  getNlpCacheSettings: async () => ({ directory: "C:\\cache" }),
  listTokenizers: mocks.list,
  loadTokenizer: mocks.load,
  encodeTokens: mocks.encode,
}));
const info = { model: "org/model", algorithm: "BPE", vocab_size: 100, bytes: 1000 };
beforeEach(async () => {
  vi.resetModules();
  NlpPage = (await import("@/pages/NlpPage")).default;
  TokenizerManagerPage = (await import("@/pages/nlp/TokenizerManagerPage")).default;
  vi.clearAllMocks();
  localStorage.clear();
  mocks.list.mockResolvedValue([]);
  mocks.load.mockResolvedValue(info);
  mocks.encode.mockResolvedValue({
    tokens: [{ id: 42, token: "hello", start: 0, end: 5, special: false }],
    decoded: "hello",
  });
}, 60_000);

it("keeps one laboratory with two experiment tabs and selects cached models without downloading", async () => {
  mocks.list.mockResolvedValue([info, { ...info, model: "org/second" }]);
  render(<NlpPage />);
  expect(screen.getByRole("heading", { name: "分词实验室" })).toBeInTheDocument();
  expect(screen.queryByRole("radio", { name: "Tokenizer 管理" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "加载 Tokenizer" })).not.toBeInTheDocument();
  const picker = screen.getByRole("combobox", { name: "实验分词器" });
  await waitFor(() => expect(picker).toBeEnabled());
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "展开已缓存分词器" }));
  await user.clear(picker);
  await user.type(picker, "second");
  await user.click(await screen.findByRole("option", { name: /org\/second/ }));
  await waitFor(() => expect(mocks.encode).toHaveBeenLastCalledWith("org/second", "", false));
  expect(mocks.load).not.toHaveBeenCalled();
  fireEvent.change(formControl(screen.getByLabelText("输入文本")), { target: { value: "shared input" } });
  fireEvent.click(screen.getByRole("radio", { name: "分词器对比" }));
  expect(formControl(screen.getByLabelText("输入文本"))).toHaveValue("shared input");
  expect(screen.getByRole("region", { name: "多 Tokenizer 对比" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "分词可视化" }));
  expect(formControl(screen.getByLabelText("输入文本"))).toHaveValue("shared input");
});

it("retains paging focus when the tokenizer's second page becomes the endpoint", async () => {
  mocks.list.mockResolvedValue([info]);
  mocks.encode.mockResolvedValue({
    tokens: Array.from({ length: 501 }, (_, i) => ({ id: i, token: `t${i}`, start: 0, end: 0, special: false })),
    decoded: "",
  });
  render(<NlpPage />);
  const next = await screen.findByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(screen.getByText("2 / 2 · 每页 500 Tokens")).toBeInTheDocument();
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
});

it("shows cache failures and retries without downloading a tokenizer", async () => {
  mocks.list.mockRejectedValueOnce(new Error("缓存读取失败")).mockResolvedValueOnce([info]);
  render(<NlpPage />);
  await screen.findByText(/缓存读取失败/);
  fireEvent.click(screen.getByRole("button", { name: "重试读取分词器" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "实验分词器" })).toHaveValue(info.model));
  expect(mocks.load).not.toHaveBeenCalled();
});

it("continues a download across tabs and restores its completion on return", async () => {
  let finish!: (value: unknown) => void;
  mocks.load.mockImplementation(
    (_model, _source, onProgress) =>
      new Promise((resolve) => {
        finish = resolve;
        onProgress({
          model: "org/model",
          source: "huggingface",
          phase: "downloading",
          downloaded: 50,
          total: 100,
          detail: "",
        });
      }),
  );
  const view = render(<TokenizerManagerPage />);
  fireEvent.change(formControl(screen.getByLabelText("Hugging Face 模型")), { target: { value: "org/model" } });
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  await waitFor(() =>
    expect(formControl(screen.getByLabelText("Tokenizer 下载进度"))).toHaveAttribute("aria-valuenow", "50"),
  );
  view.unmount();
  mocks.list.mockResolvedValue([info]);
  await act(async () => finish(info));
  render(<NlpPage />);
  expect(await screen.findByText("1 Tokens")).toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("retries failed downloads through the selected mirror", async () => {
  mocks.load.mockRejectedValueOnce("网络错误");
  render(<TokenizerManagerPage />);
  fireEvent.change(formControl(screen.getByLabelText("Hugging Face 模型")), { target: { value: "org/model" } });
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  await screen.findByText("网络错误");
  fireEvent.change(formControl(screen.getByLabelText("下载源")), { target: { value: "hf-mirror" } });
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith("org/model", "hf-mirror", expect.any(Function)));
});

it("ignores stale encode responses after input changes", async () => {
  mocks.list.mockResolvedValue([info]);
  let finish!: (value: unknown) => void;
  mocks.encode.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<NlpPage />);
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledOnce());
  fireEvent.change(formControl(screen.getByLabelText("输入文本")), { target: { value: "hello" } });
  await screen.findByRole("button", { name: "Token 0: 42" });
  await act(async () =>
    finish({ tokens: [{ id: 99, token: "stale", start: 0, end: 1, special: false }], decoded: "stale" }),
  );
  expect(screen.queryByRole("button", { name: "Token 0: 99" })).not.toBeInTheDocument();
});
afterEach(cleanup);
