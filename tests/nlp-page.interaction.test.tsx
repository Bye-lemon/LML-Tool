import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  vi.clearAllMocks();
  localStorage.clear();
  mocks.list.mockResolvedValue([]);
  mocks.load.mockResolvedValue(info);
  mocks.encode.mockResolvedValue({
    tokens: [{ id: 42, token: "hello", start: 0, end: 5, special: false }],
    decoded: "hello",
  });
});

it("keeps the download and progress across page unmount and restores completion", async () => {
  let finish!: (value: unknown) => void;
  mocks.load.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = render(<NlpPage />);
  fireEvent.change(screen.getByLabelText("Hugging Face 模型"), { target: { value: "org/model" } });
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  await waitFor(() => expect(screen.getByLabelText("Tokenizer 下载进度")).toHaveAttribute("value", "50"));
  first.unmount();
  render(<NlpPage />);
  expect(screen.getByLabelText("Tokenizer 下载进度")).toHaveAttribute("value", "50");
  expect(screen.getByLabelText("Hugging Face 模型")).toHaveValue("org/model");
  expect(mocks.load).toHaveBeenCalledTimes(1);
  await act(async () => finish(info));
  expect(await screen.findByText("1 Tokens")).toBeInTheDocument();
  expect(screen.queryByLabelText("Tokenizer 下载进度")).not.toBeInTheDocument();
});
afterEach(cleanup);

it("keeps the two top-level workbench modes distinct and restores the single sample draft", async () => {
  render(<NlpPage />);
  fireEvent.change(screen.getByLabelText("输入文本"), { target: { value: "single sample stays here" } });
  fireEvent.click(screen.getByRole("button", { name: "数据集" }));
  expect(screen.getByRole("region", { name: "分词评估数据集" })).toBeInTheDocument();
  expect(screen.queryByLabelText("输入文本")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "单模型观察" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "单样本" }));
  expect(screen.getByLabelText("输入文本")).toHaveValue("single sample stays here");
  expect(screen.getByRole("button", { name: "多模型对比" })).toBeInTheDocument();
  await waitFor(() => expect(mocks.list).toHaveBeenCalled());
});

it("loads purpose-specific examples and preserves shared text when switching experiment modes", async () => {
  render(<NlpPage />);
  fireEvent.click(screen.getByRole("button", { name: "数字" }));
  expect((screen.getByLabelText("输入文本") as HTMLTextAreaElement).value).toContain("3.1415926535");
  fireEvent.click(screen.getByRole("button", { name: "多模型对比" }));
  expect(screen.getByRole("region", { name: "多 Tokenizer 对比" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "分词结果" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "单模型观察" }));
  expect((screen.getByLabelText("输入文本") as HTMLTextAreaElement).value).toContain("3.1415926535");
  expect(screen.getByRole("region", { name: "分词结果" })).toBeInTheDocument();
  await waitFor(() => expect(mocks.list).toHaveBeenCalled());
});

it("passes the selected mirror and keeps the model available after a download failure", async () => {
  mocks.load.mockRejectedValueOnce("网络错误，请切换下载源");
  render(<NlpPage />);
  fireEvent.change(screen.getByLabelText("Hugging Face 模型"), { target: { value: "org/model" } });
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("网络错误");
  fireEvent.change(screen.getByLabelText("下载源"), { target: { value: "hf-mirror" } });
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith("org/model", "hf-mirror"));
  expect(await screen.findByText("1 Tokens")).toBeInTheDocument();
  expect(localStorage.getItem("lml-nlp-source")).toBe("hf-mirror");
});

it("restores a download that completed while the page was closed", async () => {
  let finish!: (value: unknown) => void;
  mocks.load.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = render(<NlpPage />);
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  first.unmount();
  await act(async () => finish(info));
  render(<NlpPage />);
  expect(await screen.findByText("1 Tokens")).toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("ignores a stale encode response after the input changes", async () => {
  let finish!: (value: unknown) => void;
  mocks.encode.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<NlpPage />);
  fireEvent.click(screen.getByRole("button", { name: "加载 Tokenizer" }));
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledOnce());
  fireEvent.change(screen.getByLabelText("输入文本"), { target: { value: "hello" } });
  await screen.findByRole("button", { name: "Token 0: 42" });
  await act(async () =>
    finish({ tokens: [{ id: 99, token: "stale", start: 0, end: 1, special: false }], decoded: "stale" }),
  );
  expect(screen.queryByRole("button", { name: "Token 0: 99" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Token 0: 42" }));
  expect(screen.getByText("[0, 5)")).toBeInTheDocument();
});

it("loads cached models and prevents duplicate submits", async () => {
  mocks.list.mockResolvedValue([info]);
  let finish!: (value: unknown) => void;
  mocks.load.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<NlpPage />);
  await screen.findByRole("option", { name: /org\/model/ });
  fireEvent.change(screen.getByLabelText(/本地缓存/), { target: { value: "org/model" } });
  fireEvent.submit(screen.getByLabelText("Hugging Face 模型").closest("form")!);
  expect(mocks.load).toHaveBeenCalledOnce();
  await act(async () => finish(info));
  expect(await screen.findByText("1 Tokens")).toBeInTheDocument();
});
