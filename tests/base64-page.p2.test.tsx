import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FileBase64Page, { BASE64_PREVIEW_CHARS, MAX_BASE64_FILE_BYTES } from "@/pages/FileBase64Page";
const mock = vi.hoisted(() => ({
  open: vi.fn(),
  save: vi.fn(),
  fallbackOpen: vi.fn(),
  fallbackSave: vi.fn(),
  encode: vi.fn(),
  inspect: vi.fn(),
  readAllow: vi.fn(),
  saveAllow: vi.fn(),
  readText: vi.fn(),
  writeText: vi.fn(),
  writeBytes: vi.fn(),
  copy: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mock.open, save: mock.save }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/tauri-commands", () => ({
  pickFileForBase64: mock.fallbackOpen,
  pickSaveFileForDecode: mock.fallbackSave,
  encodeFileAsBase64: mock.encode,
  inspectBase64Payload: mock.inspect,
  syncFileReadAllowlist: mock.readAllow,
  syncFileSaveAllowlist: mock.saveAllow,
  readFileAsText: mock.readText,
  writeTextToFile: mock.writeText,
  writeBase64ToFile: mock.writeBytes,
}));
vi.mock("@/lib/feedback", () => ({
  notifyOperationError: mock.error,
  notifyOperationSuccess: vi.fn(),
  copyTextToClipboard: mock.copy,
  readTextFromClipboard: vi.fn(),
}));
beforeEach(() => {
  Object.values(mock).forEach((value) => value.mockReset());
  mock.open.mockResolvedValue(null);
  mock.save.mockResolvedValue(null);
  mock.encode.mockResolvedValue("data:text/plain;base64,YQ==");
  mock.inspect.mockResolvedValue({ mime: "text/plain", size_bytes: 1, suggested_filename: "decoded.txt" });
});
afterEach(cleanup);
async function decode() {
  await userEvent.click(screen.getByRole("tab", { name: "Base64 → 文件" }));
}
function input() {
  return screen.getByPlaceholderText("粘贴 Base64 或 data:…;base64,… 内容");
}
function change(text: string) {
  fireEvent.change(input(), { target: { value: text } });
}
async function encode() {
  mock.open.mockResolvedValueOnce("C:\\mock\\test.txt");
  await userEvent.click(screen.getByRole("button", { name: "选择要编码的文件" }));
  await waitFor(() => expect(screen.getByLabelText("Base64 输出预览")).toHaveValue("YQ=="));
}
it("does not treat cancelled encode/decode dialogs as failure", async () => {
  render(<FileBase64Page />);
  await userEvent.click(screen.getByRole("button", { name: "选择要编码的文件" }));
  await decode();
  await userEvent.click(screen.getByRole("button", { name: "导入 Base64 文本" }));
  expect(mock.open).toHaveBeenCalledTimes(2);
  expect(mock.fallbackOpen).not.toHaveBeenCalled();
  expect(mock.readAllow).not.toHaveBeenCalled();
});
it("uses fallback only for a failed native dialog and grants the chosen path", async () => {
  mock.open.mockRejectedValueOnce(new Error("plugin unavailable"));
  mock.fallbackOpen.mockResolvedValueOnce("C:\\mock\\fallback.txt");
  render(<FileBase64Page />);
  await userEvent.click(screen.getByRole("button", { name: "选择要编码的文件" }));
  await waitFor(() => expect(mock.encode).toHaveBeenCalledWith("C:\\mock\\fallback.txt", true));
  expect(mock.readAllow).toHaveBeenCalledWith("C:\\mock\\fallback.txt");
});
it("does not treat either cancelled save dialog as failure", async () => {
  render(<FileBase64Page />);
  await encode();
  await userEvent.click(screen.getByRole("button", { name: "保存为文本" }));
  await decode();
  change("YQ==");
  await waitFor(() => expect(screen.getByRole("button", { name: "保存文件" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "保存文件" }));
  expect(mock.save).toHaveBeenCalledTimes(2);
  expect(mock.fallbackSave).not.toHaveBeenCalled();
  expect(mock.writeBytes).not.toHaveBeenCalled();
  expect(mock.writeText).not.toHaveBeenCalled();
});
it("bounds preview but copies/saves complete content and changes MIME without rereading", async () => {
  const payload = "YQ==".repeat(BASE64_PREVIEW_CHARS);
  mock.encode.mockResolvedValue(`data:text/plain;base64,${payload}`);
  mock.open.mockResolvedValue("C:\\mock\\large.txt");
  mock.save.mockResolvedValue("C:\\mock\\out.txt");
  render(<FileBase64Page />);
  await userEvent.click(screen.getByRole("button", { name: "选择要编码的文件" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Base64 输出预览")).toHaveValue(payload.slice(0, BASE64_PREVIEW_CHARS)),
  );
  expect(screen.getByText(/复制和保存包含完整内容/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "复制" }));
  expect(mock.copy).toHaveBeenCalledWith(payload, expect.anything());
  await userEvent.click(screen.getByRole("switch", { name: /包含 MIME 前缀/ }));
  await userEvent.click(screen.getByRole("button", { name: "保存为文本" }));
  expect(mock.writeText).toHaveBeenCalledWith(`data:text/plain;base64,${payload}`, "C:\\mock\\out.txt");
  expect(mock.encode).toHaveBeenCalledTimes(1);
  expect(mock.readAllow).toHaveBeenCalledTimes(1);
});
it("ignores late encode completion after reset", async () => {
  let finish!: (text: string) => void;
  mock.encode.mockReturnValue(
    new Promise<string>((resolve) => {
      finish = resolve;
    }),
  );
  mock.open.mockResolvedValue("C:\\mock\\slow.txt");
  render(<FileBase64Page />);
  await userEvent.click(screen.getByRole("button", { name: "选择要编码的文件" }));
  await waitFor(() => expect(mock.encode).toHaveBeenCalled());
  await userEvent.click(screen.getByRole("button", { name: "重选" }));
  await act(async () => finish("data:text/plain;base64,YQ=="));
  expect(screen.getByLabelText("Base64 输出预览")).toHaveValue("");
});
it("invalidates inspection immediately and ignores stale results after clear", async () => {
  let first!: (value: unknown) => void;
  let second!: (value: unknown) => void;
  mock.inspect
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          first = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          second = resolve;
        }),
    );
  render(<FileBase64Page />);
  await decode();
  change("YQ==");
  await waitFor(() => expect(mock.inspect).toHaveBeenCalledTimes(1));
  change("Yg==");
  expect(screen.getByRole("button", { name: "保存文件" })).toBeDisabled();
  await waitFor(() => expect(mock.inspect).toHaveBeenCalledTimes(2));
  await act(async () => second({ mime: "image/png", size_bytes: 2, suggested_filename: "new.png" }));
  expect(screen.getByLabelText("文件名")).toHaveValue("new.png");
  await userEvent.click(screen.getByRole("button", { name: "清空" }));
  await act(async () => first({ mime: "text/plain", size_bytes: 1, suggested_filename: "old.txt" }));
  expect(screen.getByRole("button", { name: "保存文件" })).toBeDisabled();
  expect(screen.getByText("等待输入…")).toBeInTheDocument();
});
it("rejects oversized File inputs before any reader", async () => {
  const file = new File(["x"], "huge.txt", { type: "text/plain" });
  Object.defineProperty(file, "size", { value: MAX_BASE64_FILE_BYTES + 1 });
  const read = vi.fn();
  Object.defineProperty(file, "text", { value: read });
  const view = render(<FileBase64Page />);
  fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(mock.error).toHaveBeenCalled());
  await decode();
  fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(mock.error).toHaveBeenCalledTimes(2));
  expect(read).not.toHaveBeenCalled();
  expect(mock.encode).not.toHaveBeenCalled();
});
it("does not overwrite manually edited text with a late imported file", async () => {
  let finish!: (text: string) => void;
  const file = new File(["x"], "slow.txt", { type: "text/plain" });
  Object.defineProperty(file, "text", {
    value: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  const view = render(<FileBase64Page />);
  await decode();
  fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  change("Yg==");
  await act(async () => finish("YQ=="));
  expect(input()).toHaveValue("Yg==");
});

it("aborts an in-memory FileReader when the encoded file is reset", async () => {
  const abort = vi.fn();
  const original = globalThis.FileReader;
  class MockReader {
    result = null;
    error = null;
    onload = null;
    onerror = null;
    onabort: (() => void) | null = null;
    readAsDataURL() {}
    abort() {
      abort();
      this.onabort?.();
    }
  }
  vi.stubGlobal("FileReader", MockReader);
  try {
    const view = render(<FileBase64Page />);
    const file = new File(["x"], "mock.txt", { type: "text/plain" });
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await userEvent.click(await screen.findByRole("button", { name: "重选" }));
    expect(abort).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("Base64 输出预览")).toHaveValue("");
    expect(mock.error).not.toHaveBeenCalled();
  } finally {
    vi.stubGlobal("FileReader", original);
  }
});

it("formats file output as URL-safe without padding but keeps data URI canonical", async () => {
  mock.open.mockResolvedValue("C:\\mock\\bytes.bin");
  mock.encode.mockResolvedValue("data:application/octet-stream;base64,+/8=");
  render(<FileBase64Page />);
  await userEvent.click(screen.getByRole("button", { name: "选择要编码的文件" }));
  await waitFor(() => expect(screen.getByLabelText("Base64 输出预览")).toHaveValue("+/8="));
  await userEvent.click(screen.getByRole("switch", { name: "URL-safe 输出" }));
  await userEvent.click(screen.getByRole("switch", { name: "保留 = 填充" }));
  expect(screen.getByLabelText("Base64 输出预览")).toHaveValue("-_8");
  await userEvent.click(screen.getByRole("switch", { name: /包含 MIME 前缀/ }));
  expect(screen.getByLabelText("Base64 输出预览")).toHaveValue("data:application/octet-stream;base64,+/8=");
  expect(mock.encode).toHaveBeenCalledTimes(1);
});

it("normalizes URL-safe input before native inspect and native file save", async () => {
  mock.save.mockResolvedValue("C:\\mock\\bytes.bin");
  mock.writeBytes.mockResolvedValue({ size_bytes: 1 });
  render(<FileBase64Page />);
  await decode();
  change("_w");
  await waitFor(() => expect(mock.inspect).toHaveBeenCalledWith("/w=="));
  await userEvent.click(screen.getByRole("button", { name: "保存文件" }));
  expect(mock.writeBytes).toHaveBeenCalledWith("/w==", "C:\\mock\\bytes.bin");
});

it("rejects malformed file Base64 before invoking native inspect", async () => {
  render(<FileBase64Page />);
  await decode();
  expect(screen.getByLabelText("Base64 内容")).toBeInTheDocument();
  change("YQ$=");
  expect(await screen.findByText("Base64 含非法字符")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Base64 含非法字符");
  expect(mock.inspect).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "保存文件" })).toBeDisabled();
});
