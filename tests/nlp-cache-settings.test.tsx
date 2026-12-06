import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NlpCacheSettings from "@/pages/settings/NlpCacheSettings";

const mocks = vi.hoisted(() => ({ get: vi.fn(), preview: vi.fn(), apply: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({
  getNlpCacheSettings: mocks.get,
  previewNlpCacheMigration: mocks.preview,
  applyNlpCacheMigration: mocks.apply,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const plan = {
  source: "C:\\old",
  destination: "D:\\cache",
  files: ["model/tokenizer.json"],
  bytes: 100,
  digest: "snapshot",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ directory: "C:\\old" });
  mocks.preview.mockResolvedValue(plan);
  mocks.apply.mockResolvedValue({ directory: "D:\\cache" });
});
afterEach(cleanup);

async function preview() {
  render(<NlpCacheSettings />);
  await waitFor(() => expect(screen.getByLabelText("新缓存目录")).toHaveValue("C:\\old"));
  fireEvent.change(screen.getByLabelText("新缓存目录"), { target: { value: "D:\\cache" } });
  fireEvent.click(screen.getByRole("button", { name: "预览迁移范围" }));
  await screen.findByRole("region", { name: "迁移预览" });
}
it("requires preview and explicit confirmation, using the exact preview fingerprint", async () => {
  await preview();
  expect(mocks.apply).not.toHaveBeenCalled();
  const fileList = screen.getByRole("region", { name: "NLP 缓存迁移文件清单，可键盘滚动" });
  expect(fileList).toHaveAttribute("tabindex", "0");
  expect(fileList).toHaveClass("focus-windows");
  expect(within(fileList).getByRole("list")).toHaveTextContent("model/tokenizer.json");
  fileList.focus();
  expect(fileList).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "确认迁移并切换目录" }));
  await screen.findByText("缓存目录已切换");
  expect(mocks.apply).toHaveBeenCalledWith("D:\\cache", "snapshot");
});
it("announces an empty cache migration preview without a false file list", async () => {
  mocks.preview.mockResolvedValue({ ...plan, files: [] });
  await preview();
  expect(screen.getByRole("status")).toHaveTextContent("没有现有缓存，仅切换后续缓存位置。");
  expect(screen.queryByRole("region", { name: "NLP 缓存迁移文件清单，可键盘滚动" })).not.toBeInTheDocument();
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("invalidates preview when the destination changes", async () => {
  await preview();
  fireEvent.change(screen.getByLabelText("新缓存目录"), { target: { value: "E:\\other" } });
  expect(screen.queryByRole("button", { name: "确认迁移并切换目录" })).not.toBeInTheDocument();
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("locks the destination during migration and preserves current directory after failure", async () => {
  let reject!: (error: Error) => void;
  mocks.apply.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  await preview();
  fireEvent.click(screen.getByRole("button", { name: "确认迁移并切换目录" }));
  expect(screen.getByLabelText("新缓存目录")).toBeDisabled();
  await act(async () => reject(new Error("磁盘空间不足")));
  expect(screen.getByText("磁盘空间不足")).toBeInTheDocument();
  expect(screen.getByText("C:\\old")).toBeInTheDocument();
  expect(screen.queryByText("缓存目录已切换")).not.toBeInTheDocument();
});

it("shows a retry after the initial read fails and reloads the cache directory", async () => {
  mocks.get.mockRejectedValueOnce(new Error("缓存目录读取失败")).mockResolvedValueOnce({ directory: "D:\\cache" });
  render(<NlpCacheSettings />);
  await screen.findByText("缓存目录读取失败");
  expect(screen.getByText("读取缓存设置失败")).toBeInTheDocument();
  expect(screen.queryByLabelText("新缓存目录")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.getByLabelText("新缓存目录")).toHaveValue("D:\\cache"));
  expect(mocks.get).toHaveBeenCalledTimes(2);
});
