import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ParquetViewerPage from "@/pages/ParquetViewerPage";

const mocks = vi.hoisted(() => ({
  parquetMetadataAsync: vi.fn(),
  parquetReadObjects: vi.fn(),
  executeParquetSql: vi.fn(),
}));

vi.mock("@/lib/browser-download", () => ({ downloadBlob: vi.fn().mockResolvedValue(undefined) }));

vi.mock("hyparquet", () => ({
  parquetMetadataAsync: mocks.parquetMetadataAsync,
  parquetReadObjects: mocks.parquetReadObjects,
}));
vi.mock("hyparquet-compressors", () => ({ compressors: {} }));
vi.mock("@/lib/parquet-sql", () => ({ executeParquetSql: mocks.executeParquetSql }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.parquetMetadataAsync.mockResolvedValue({
    schema: [
      { type: "BYTE_ARRAY", name: "text", repetition_type: "OPTIONAL", logical_type: { type: "STRING" } },
      { type: "INT32", name: "id", repetition_type: "REQUIRED" },
    ],
    num_rows: 6,
    created_by: "test fixture",
    version: 1,
    metadata_length: 12,
    row_groups: [
      {
        num_rows: 6,
        total_compressed_size: 48,
        total_byte_size: 72,
        columns: [
          {
            meta_data: {
              path_in_schema: ["text"],
              total_compressed_size: 32,
              total_uncompressed_size: 48,
              statistics: { null_count: 1, min_value: "bad�", max_value: "你好 👋" },
            },
          },
          {
            meta_data: {
              path_in_schema: ["id"],
              total_compressed_size: 16,
              total_uncompressed_size: 24,
              statistics: { null_count: 0, min_value: 1, max_value: 6 },
            },
          },
        ],
      },
    ],
  });
  mocks.parquetReadObjects.mockResolvedValue([
    { text: "你好 👋", id: 1 },
    { text: null, id: 2 },
    { text: "你好 👋", id: 3 },
    { text: "bad�", id: 4 },
    { text: "zero\u200Bwidth", id: 5 },
    { text: "", id: 6 },
  ]);
  mocks.executeParquetSql.mockResolvedValue({
    columns: ["id", "text"],
    rows: [{ id: 1, text: "你好 👋" }],
    truncated: false,
    elapsedMs: 4,
  });
});

async function openFixture() {
  const { container } = render(<ParquetViewerPage />);
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Parquet file input was not rendered");
  const bytes = readFileSync(resolve(process.cwd(), "tests/fixtures/corpus-snappy.parquet"));
  const file = new File([new Uint8Array(bytes)], "corpus-snappy.parquet");
  fireEvent.change(input, { target: { files: [file] } });
  return screen.findByRole("table", { name: "Parquet 数据预览" });
}

it("keeps focus in the Parquet row pager at the first and last pages", async () => {
  const metadata = await mocks.parquetMetadataAsync();
  mocks.parquetMetadataAsync.mockResolvedValue({ ...metadata, num_rows: 101 });
  mocks.parquetReadObjects.mockResolvedValue(Array.from({ length: 101 }, (_, i) => ({ text: `row-${i}`, id: i + 1 })));
  await openFixture();
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(screen.getByRole("table", { name: "Parquet 数据预览" })).toHaveTextContent("row-100");
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
});

it("loads a real Parquet fixture and exposes the active data view with arrow-key navigation", async () => {
  const user = userEvent.setup();
  await openFixture();

  const tablist = screen.getByRole("tablist", { name: "Parquet 数据视图" });
  const rowsTab = within(tablist).getByRole("tab", { name: "数据预览" });
  const sqlTab = within(tablist).getByRole("tab", { name: "SQL 查询" });
  const structureTab = within(tablist).getByRole("tab", { name: "Schema 与 Row groups" });
  expect(tablist).not.toHaveAttribute("tabindex", "0");
  expect(tablist).not.toHaveAttribute("aria-activedescendant");
  expect(rowsTab).toHaveAttribute("aria-selected", "true");
  expect(rowsTab).toHaveAttribute("tabindex", "0");
  expect(sqlTab).toHaveAttribute("tabindex", "-1");
  expect(rowsTab).toHaveAttribute("aria-controls", "parquet-view-panel");
  expect(screen.getByRole("tabpanel", { name: "数据预览" })).toBeInTheDocument();
  const previewScrollRegion = screen.getByRole("region", { name: "Parquet 数据预览表格，可键盘滚动" });
  expect(previewScrollRegion).toHaveAttribute("tabindex", "0");
  expect(screen.getAllByText("你好 👋")).toHaveLength(2);

  rowsTab.focus();
  await user.keyboard("{ArrowRight}");
  expect(sqlTab).toHaveAttribute("aria-selected", "true");
  expect(sqlTab).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "SQL 查询" })).toBeInTheDocument();

  await user.keyboard("{End}");
  expect(structureTab).toHaveAttribute("aria-selected", "true");
  expect(structureTab).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "Schema 与 Row groups" })).toBeInTheDocument();
  expect(screen.getByText(/Schema · 2 列/)).toBeInTheDocument();

  await user.keyboard("{Home}");
  expect(rowsTab).toHaveAttribute("aria-selected", "true");
  expect(rowsTab).toHaveFocus();
});

it("announces selected Parquet row groups and schema columns", async () => {
  const user = userEvent.setup();
  await openFixture();

  const fileLayout = screen.getByRole("listbox", { name: "Parquet 文件 row group 布局" });
  const layoutGroup = within(fileLayout).getByRole("option", { name: "查看 row group 0" });
  expect(layoutGroup).toHaveAttribute("aria-selected", "true");
  await user.click(layoutGroup);

  const panel = screen.getByRole("tabpanel", { name: "Schema 与 Row groups" });
  const rowGroups = within(panel).getByRole("listbox", { name: "Parquet Row groups" });
  expect(within(rowGroups).getByRole("option")).toHaveAttribute("aria-selected", "true");

  const schema = within(panel).getByRole("listbox", { name: "Parquet Schema 列" });
  const options = within(schema).getAllByRole("option");
  const textColumn = options.find((option) => option.textContent?.includes("text"));
  const idColumn = options.find((option) => option.textContent?.includes("id"));
  expect(options.filter((option) => option.tabIndex === 0)).toHaveLength(1);
  expect(textColumn).toBeDefined();
  expect(idColumn).toBeDefined();
  expect(idColumn).toHaveAttribute("aria-selected", "false");
  textColumn!.focus();
  fireEvent.keyDown(textColumn!, { key: " ", code: "Space" });
  expect(textColumn).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{ArrowDown}");
  expect(idColumn).toHaveFocus();
  expect(idColumn).toHaveAttribute("aria-selected", "true");
  expect(within(panel).getByText("列统计 · id")).toBeVisible();
});

it("searches loaded rows and announces ascending/descending sort direction", async () => {
  const user = userEvent.setup();
  const table = await openFixture();
  const bodyRows = () => within(table).getAllByRole("row").slice(1);

  expect(bodyRows()).toHaveLength(6);
  const idHeader = within(table).getByRole("columnheader", { name: /^id(?:\s|$)/ });
  const idSort = within(idHeader).getByRole("button", { name: "id" });
  await user.click(idSort);
  expect(idHeader).toHaveAttribute("aria-sort", "ascending");
  await waitFor(() => expect(bodyRows()[0]).toHaveTextContent("1你好 👋"));

  await user.click(idSort);
  expect(idHeader).toHaveAttribute("aria-sort", "descending");
  await waitFor(() => expect(bodyRows()[0]).toHaveTextContent("6"));

  await user.type(screen.getByRole("textbox", { name: "搜索已载入的行" }), "bad");
  expect(screen.getByText("1 条匹配").closest('[role="status"]')).toHaveAttribute("aria-live", "polite");
  expect(bodyRows()).toHaveLength(1);
  expect(bodyRows()[0]).toHaveTextContent("bad�");
});

it("announces the loaded-row count and clears the CSV export notice", async () => {
  await openFixture();
  expect(screen.getByText("6 条匹配").closest('[role="status"]')).toHaveAttribute("aria-live", "polite");

  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "导出 CSV" }));
    await Promise.resolve();
  });
  const exportNotice = screen
    .getAllByRole("status")
    .find((status) => status.textContent?.includes("已导出当前已载入且筛选后的记录"));
  expect(exportNotice).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(2200);
  });
  const rowSummary = screen.getAllByRole("status").find((status) => status.textContent?.includes("已载入 6 行"));
  expect(rowSummary).toBeInTheDocument();
});

it("bounds long SQL results, names the table, and announces query completion", async () => {
  const user = userEvent.setup();
  mocks.executeParquetSql.mockResolvedValue({
    columns: ["id", "text"],
    rows: Array.from({ length: 250 }, (_, id) => ({ id, text: `synthetic result ${id}` })),
    truncated: false,
    elapsedMs: 4,
  });
  await openFixture();

  await user.click(screen.getByRole("tab", { name: "SQL 查询" }));
  await user.click(screen.getByRole("button", { name: "执行查询" }));

  const table = await screen.findByRole("table", { name: "SQL 查询结果" });
  const resultScrollRegion = screen.getByRole("region", { name: "SQL 查询结果表格，可键盘滚动" });
  expect(resultScrollRegion).toHaveAttribute("tabindex", "0");
  expect(resultScrollRegion).toHaveClass("focus-windows");
  expect(resultScrollRegion.parentElement).toHaveClass("max-h-[min(56dvh,38rem)]");
  expect(within(resultScrollRegion).getByRole("table", { name: "SQL 查询结果" })).toBe(table);
  expect(within(table).getAllByRole("row")).toHaveLength(251);
  expect(within(table).getByRole("columnheader", { name: "id" })).toHaveAttribute("scope", "col");
  expect(within(table).getByRole("columnheader", { name: "text" })).toHaveAttribute("scope", "col");
  expect(screen.getByRole("status", { name: "SQL 查询结果状态" })).toHaveTextContent("250 行 · 2 列 · 4 ms");
});

it("shows an explicit empty state for a successful SQL query with no rows", async () => {
  const user = userEvent.setup();
  mocks.executeParquetSql.mockResolvedValue({ columns: ["id"], rows: [], truncated: false, elapsedMs: 1 });
  await openFixture();

  await user.click(screen.getByRole("tab", { name: "SQL 查询" }));
  await user.click(screen.getByRole("button", { name: "执行查询" }));

  expect(await screen.findByText("查询已完成，没有匹配记录。")).toBeInTheDocument();
  expect(screen.getByRole("status", { name: "SQL 查询结果状态" })).toHaveTextContent("0 行 · 1 列");
});
