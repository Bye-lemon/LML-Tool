import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  expect(screen.getByText("model/tokenizer.json")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "确认迁移并切换目录" }));
  await screen.findByText("缓存目录已切换");
  expect(mocks.apply).toHaveBeenCalledWith("D:\\cache", "snapshot");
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
