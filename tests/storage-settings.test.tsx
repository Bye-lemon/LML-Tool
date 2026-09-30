import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StorageSettings from "@/pages/settings/StorageSettings";

const mocks = vi.hoisted(() => ({
  report: vi.fn(),
  preview: vi.fn(),
  schedule: vi.fn(),
  cancel: vi.fn(),
  previewCleanup: vi.fn(),
  cleanup: vi.fn(),
  previewOptimize: vi.fn(),
  optimize: vi.fn(),
  pick: vi.fn(),
}));
vi.mock("@/lib/tauri-commands", () => ({
  getStorageReport: mocks.report,
  previewStorageMigration: mocks.preview,
  scheduleStorageMigration: mocks.schedule,
  cancelStorageMigration: mocks.cancel,
  previewStorageBackupCleanup: mocks.previewCleanup,
  cleanupStorageBackup: mocks.cleanup,
  previewImageGenStorageOptimization: mocks.previewOptimize,
  optimizeImageGenStorage: mocks.optimize,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.pick }));

const plan = {
  logical_path: "C:\\Users\\test\\.lml-tool",
  source: "C:\\Users\\test\\.lml-tool",
  destination: "D:\\lml-tool-data",
  bytes: 2048,
  file_count: 2,
  files: ["config.toml", "image-gen-history/task/input-0.png"],
  available_bytes: 100000,
  revision: "preview-revision",
};
const gallery = {
  path: "gallery.sqlite3",
  database_bytes: 1024,
  thumbnail_count: 2,
  thumbnail_bytes: 500,
  unused_page_bytes: 100,
  revision: "gallery-revision",
};
const usage = {
  total_bytes: 2048,
  roots: [
    {
      id: "data",
      label: "应用数据",
      path: plan.source,
      physical_path: plan.source,
      bytes: 2048,
      files: 2,
      linked: false,
      warnings: [],
      largest: [{ path: "input-0.png", bytes: 1800 }],
      groups: [{ id: "images", label: "生图输入快照", bytes: 1800, files: 1 }],
    },
  ],
  warnings: [],
  migration: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.report.mockResolvedValue(usage);
  mocks.preview.mockResolvedValue(plan);
  mocks.previewOptimize.mockResolvedValue(gallery);
  mocks.optimize.mockResolvedValue(500);
  mocks.schedule.mockImplementation(async () => {
    mocks.report.mockResolvedValue({
      ...usage,
      migration: { id: "migration-id", phase: "pending", plan, retained_paths: [], message: "已安排下次启动迁移" },
    });
  });
  mocks.previewCleanup.mockResolvedValue({ paths: ["C:\\backup"], files: 2, bytes: 2048, revision: "backup-revision" });
  mocks.cleanup.mockResolvedValue(2048);
  mocks.cancel.mockResolvedValue(undefined);
});
afterEach(cleanup);

async function loaded() {
  render(<StorageSettings />);
  await waitFor(() => expect(screen.getByRole("button", { name: "重新分析" })).toBeEnabled());
}
async function preview() {
  await loaded();
  fireEvent.change(screen.getByLabelText("新数据目录（必须尚不存在）"), { target: { value: plan.destination } });
  await userEvent.click(screen.getByRole("button", { name: "预览迁移范围" }));
  return await screen.findByRole("alertdialog");
}

it("shows categorized usage and opens a concrete migration preview without applying it", async () => {
  const dialog = await preview();
  expect(screen.getByRole("meter", { name: "生图输入快照", hidden: true })).toHaveAttribute("aria-valuenow", "1800");
  expect(dialog).toHaveTextContent(plan.source);
  expect(dialog).toHaveTextContent(plan.destination);
  expect(dialog).toHaveTextContent("退出前新增或修改的数据也会迁移");
  const fileList = within(dialog).getByRole("region", { name: "迁移预览文件清单，可键盘滚动" });
  expect(fileList).toHaveAttribute("tabindex", "0");
  expect(fileList).toHaveClass("focus-windows");
  expect(within(fileList).getByRole("list")).toHaveTextContent("config.toml");
  expect(within(fileList).getByRole("list")).toHaveTextContent("image-gen-history/task/input-0.png");
  fileList.focus();
  expect(fileList).toHaveFocus();
  expect(mocks.schedule).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(mocks.schedule).not.toHaveBeenCalled();
});

it("schedules exactly the confirmed plan and exposes cancellation while keeping the old location", async () => {
  const dialog = await preview();
  await userEvent.click(within(dialog).getByRole("button", { name: "确认，安排下次启动迁移" }));
  expect(await screen.findByRole("button", { name: "取消待执行迁移" })).toBeEnabled();
  expect(mocks.schedule).toHaveBeenCalledWith(plan);
  expect(screen.getAllByText(plan.source).length).toBeGreaterThan(0);
  await userEvent.click(screen.getByRole("button", { name: "取消待执行迁移" }));
  expect(mocks.cancel).toHaveBeenCalledOnce();
});

it("locks confirmation while scheduling and displays failures without claiming migration success", async () => {
  let reject!: (reason: Error) => void;
  mocks.schedule.mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const dialog = await preview();
  await userEvent.click(within(dialog).getByRole("button", { name: "确认，安排下次启动迁移" }));
  expect(within(dialog).getByRole("button", { name: "取消" })).toBeDisabled();
  await act(async () => reject(new Error("目录内容已变化")));
  expect(await screen.findByText(/目录内容已变化/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "取消待执行迁移" })).not.toBeInTheDocument();
});

it("requires confirmation to optimize regenerable thumbnails while preserving originals", async () => {
  await loaded();
  await userEvent.click(screen.getByRole("button", { name: "预览生图缓存优化" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("原图和蒙版保留");
  expect(mocks.optimize).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "确认优化生图缓存" }));
  await waitFor(() => expect(mocks.optimize).toHaveBeenCalledWith(gallery));
  expect(await screen.findByText(/本次释放 500 B/)).toBeVisible();
});

it("previews backup cleanup and prevents another migration while a backup remains", async () => {
  mocks.report.mockResolvedValue({
    ...usage,
    migration: { id: "done", phase: "complete", plan, retained_paths: ["C:\\backup"], message: "迁移完成" },
  });
  await loaded();
  expect(screen.getByLabelText("新数据目录（必须尚不存在）")).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "预览迁移副本清理" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("C:\\backup");
  expect(mocks.cleanup).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "确认删除迁移副本" }));
  await waitFor(() =>
    expect(mocks.cleanup).toHaveBeenCalledWith({
      paths: ["C:\\backup"],
      files: 2,
      bytes: 2048,
      revision: "backup-revision",
    }),
  );
});

it("keeps usage visible when the optional Gallery database analysis fails", async () => {
  mocks.previewOptimize.mockRejectedValue(new Error("database locked"));
  await loaded();
  expect(screen.getByRole("region", { name: "应用数据" })).toBeVisible();
  expect(screen.getByText(/database locked/)).toBeVisible();
});
