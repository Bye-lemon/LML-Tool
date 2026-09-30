import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CodeStatsPage from "@/pages/CodeStatsPage";
import { CodeStatsTable } from "@/components/code-stats/CodeStatsTable";
import type { CodeStatsReport } from "@/types/code-stats";

const mocks = vi.hoisted(() => ({
  scan: vi.fn(),
  progress: vi.fn(),
  cancel: vi.fn(),
  open: vi.fn(),
  desktop: vi.fn(() => true),
  download: vi.fn(),
}));
vi.mock("@/lib/tauri-commands", () => ({
  scanCodeStats: mocks.scan,
  getCodeStatsProgress: mocks.progress,
  cancelCodeStats: mocks.cancel,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: mocks.desktop }));
vi.mock("@/lib/code-stats", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  downloadCodeStats: mocks.download,
}));
// Give Recharts a measured canvas in jsdom; browser QA covers actual responsiveness.
vi.mock("recharts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div style={{ width: 600, height: 320 }}>{children}</div>
  ),
}));

const report: CodeStatsReport = {
  root: "D:\\demo",
  options: {
    path: "D:\\demo",
    excludes: [".git", "node_modules", "target", "dist", "build", ".venv", "venv"],
    includeHidden: false,
    respectIgnore: true,
  },
  totals: { files: 2, code: 8, comments: 2, blanks: 1, lines: 11 },
  languages: [
    { language: "Rust", files: 1, code: 5, comments: 1, blanks: 1, lines: 7 },
    { language: "Python", files: 1, code: 3, comments: 1, blanks: 0, lines: 4 },
  ],
  files: [
    { path: "src/main.rs", language: "Rust", code: 5, comments: 1, blanks: 1, lines: 7 },
    { path: "scripts/统计.py", language: "Python", code: 3, comments: 1, blanks: 0, lines: 4 },
  ],
  filesTruncated: false,
  warnings: [],
  elapsedMs: 80,
  scannedAt: "2026-09-05T12:00:00Z",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.desktop.mockReturnValue(true);
  mocks.scan.mockResolvedValue(report);
  mocks.progress.mockResolvedValue(null);
  mocks.cancel.mockResolvedValue(true);
  mocks.open.mockResolvedValue("D:\\demo");
});
afterEach(cleanup);

it("keeps paging focus with the available button at either file table endpoint", async () => {
  const dense = {
    ...report,
    files: Array.from({ length: 51 }, (_, i) => ({ ...report.files[0], path: `src/file-${i}.rs` })),
  };
  render(<CodeStatsTable report={dense} language="" onLanguageChange={vi.fn()} />);
  await userEvent.click(screen.getByRole("tab", { name: "文件明细" }));
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(next).toBeDisabled();
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  expect(previous).toBeDisabled();
  await waitFor(() => expect(next).toHaveFocus());
});

async function start() {
  await userEvent.click(screen.getByRole("button", { name: "选择目录" }));
  await userEvent.click(screen.getByRole("button", { name: "开始统计" }));
}

it("selects a directory, sends options, displays both views and filters files by language", async () => {
  render(<CodeStatsPage />);
  expect(screen.getByRole("button", { name: "开始统计" })).toBeDisabled();
  await start();
  expect(mocks.scan).toHaveBeenCalledWith(report.options, expect.any(String));
  const table = await screen.findByRole("table", { name: "语言汇总表" });
  const tableRegion = screen.getByRole("region", { name: "语言汇总表，可横向滚动" });
  expect(tableRegion).toHaveAttribute("tabindex", "0");
  expect(tableRegion).toHaveClass("focus-windows");
  expect(table.parentElement).toBe(tableRegion);
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(table).getByRole("rowheader", { name: "Python" })).toHaveAttribute("scope", "row");
  expect(screen.getByText("语言分布")).toBeInTheDocument();
  expect(screen.getByText("语言行数构成")).toBeInTheDocument();
  await userEvent.click(within(table).getByRole("button", { name: "Python" }));
  expect(await screen.findByText("scripts/统计.py")).toBeInTheDocument();
  expect(screen.queryByText("src/main.rs")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.getByText("src/main.rs")).toBeInTheDocument();
  const filesRegion = screen.getByRole("region", { name: "文件明细表，可横向滚动" });
  expect(filesRegion).toHaveAttribute("tabindex", "0");
  expect(
    within(screen.getByRole("table", { name: "文件明细表" })).getByRole("rowheader", { name: "src/main.rs" }),
  ).toHaveAttribute("scope", "row");
  await userEvent.type(screen.getByRole("textbox", { name: "搜索统计明细" }), "main");
  expect(screen.queryByText("scripts/统计.py")).not.toBeInTheDocument();
  expect(await within(screen.getByRole("region", { name: "统计明细" })).findByRole("status")).toHaveTextContent(
    "共 1 条",
  );
  await userEvent.click(screen.getByRole("button", { name: "导出当前筛选 CSV" }));
  expect(mocks.download.mock.calls[0]![0]).toContain("src/main.rs");
  expect(mocks.download.mock.calls[0]![0]).not.toContain("统计.py");
  const search = screen.getByRole("textbox", { name: "搜索统计明细" });
  await userEvent.clear(search);
  await userEvent.type(search, "not-found");
  expect(await screen.findByText("没有匹配的记录，请调整搜索或语言筛选。")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "文件明细表，可横向滚动" })).not.toHaveAttribute("tabindex");
});

it("prevents overlapping scans, keeps the last result on failure, and permits retry", async () => {
  render(<CodeStatsPage />);
  await start();
  await screen.findByRole("table", { name: "语言汇总表" });
  let fail!: (reason: Error) => void;
  mocks.scan.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  fireEvent.change(screen.getByLabelText("项目目录"), { target: { value: "D:\\missing" } });
  expect(screen.getByText(/条件已修改/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "开始统计" }));
  expect(screen.getByLabelText("项目目录")).toBeDisabled();
  fireEvent.submit(screen.getByLabelText("项目目录").closest("form")!);
  expect(mocks.scan).toHaveBeenCalledTimes(2);
  await act(async () => fail(new Error("无法访问目录")));
  expect(await screen.findByRole("alert")).toHaveTextContent("上次成功");
  expect(screen.getByRole("table", { name: "语言汇总表" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "开始统计" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});

it("handles directory picker cancellation and an empty result", async () => {
  mocks.open.mockResolvedValueOnce(null);
  mocks.scan.mockResolvedValue({
    ...report,
    totals: { files: 0, code: 0, comments: 0, blanks: 0, lines: 0 },
    languages: [],
    files: [],
  });
  render(<CodeStatsPage />);
  await userEvent.click(screen.getByRole("button", { name: "选择目录" }));
  expect(screen.getByLabelText("项目目录")).toHaveValue("");
  await start();
  expect(await screen.findByText(/未找到可统计的源文件/)).toBeInTheDocument();
  expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
});

it("explains the desktop requirement without invoking native APIs", () => {
  mocks.desktop.mockReturnValue(false);
  render(<CodeStatsPage />);
  expect(screen.getByRole("button", { name: "选择目录" })).toBeDisabled();
  expect(screen.getByText(/请在桌面应用中使用此工具/)).toBeInTheDocument();
  expect(mocks.scan).not.toHaveBeenCalled();
});

it("paginates file details and exports matching rows beyond the current page", async () => {
  const large = {
    ...report,
    files: Array.from({ length: 55 }, (_, i) => ({ ...report.files[0]!, path: `src/file-${i}.rs`, code: i })),
  };
  render(<CodeStatsTable report={large} language="" onLanguageChange={vi.fn()} />);
  await userEvent.click(screen.getByRole("tab", { name: "文件明细" }));
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(51);
  await userEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(6);
  await userEvent.click(screen.getByRole("button", { name: "导出当前筛选 CSV" }));
  expect(mocks.download.mock.calls[0]![0].split("\r\n")).toHaveLength(56);
  await userEvent.click(screen.getByRole("button", { name: "代码行" }));
  expect(screen.getByText("src/file-0.rs")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
});

it("shows polled progress and cooperatively cancels without replacing the last result", async () => {
  render(<CodeStatsPage />);
  await start();
  await screen.findByRole("table", { name: "语言汇总表" });
  let rejectScan!: (reason: Error) => void;
  mocks.scan.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectScan = reject;
      }),
  );
  mocks.progress.mockResolvedValue({
    visitedFiles: 24,
    processedFiles: 8,
    currentFile: "src/large.rs",
    cancelRequested: false,
  });
  await userEvent.click(screen.getByRole("button", { name: "开始统计" }));
  expect(await screen.findByText(/已检查 24 个文件，已处理 8 个源文件/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "取消统计" }));
  expect(mocks.cancel).toHaveBeenCalledWith(mocks.scan.mock.calls[1]![1]);
  expect(screen.getByRole("button", { name: "正在停止…" })).toBeDisabled();
  await act(async () => rejectScan(new Error("统计已取消；未发布不完整结果")));
  expect(await screen.findByText(/统计已取消；未发布不完整结果。下方保留/)).toBeInTheDocument();
  expect(screen.getByRole("table", { name: "语言汇总表" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "开始统计" })).toBeEnabled();
});

it("requests cancellation for its own active job on page unmount", async () => {
  let resolveScan!: (value: CodeStatsReport) => void;
  mocks.scan.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveScan = resolve;
      }),
  );
  const view = render(<CodeStatsPage />);
  await start();
  const id = mocks.scan.mock.calls[0]![1];
  view.unmount();
  expect(mocks.cancel).toHaveBeenCalledWith(id);
  await act(async () => resolveScan(report));
});

it("keeps scanning and permits another cancel attempt if cancellation fails", async () => {
  let rejectScan!: (reason: Error) => void;
  mocks.scan.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectScan = reject;
      }),
  );
  mocks.cancel.mockRejectedValueOnce(new Error("injected cancel failure"));
  render(<CodeStatsPage />);
  await start();
  await userEvent.click(screen.getByRole("button", { name: "取消统计" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("无法请求取消");
  expect(screen.getByRole("button", { name: "取消统计" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "统计中…" })).toBeDisabled();
  await act(async () => rejectScan(new Error("injected scan failure")));
});

it("recognizes structured queue cancellation without displaying a generic object error", async () => {
  mocks.scan.mockRejectedValueOnce({ code: "cancelled", message: "任务已取消", retryable: false });
  render(<CodeStatsPage />);
  await start();
  expect(await screen.findByText(/统计已取消；未发布不完整结果/)).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "开始统计" })).toBeEnabled();
});
