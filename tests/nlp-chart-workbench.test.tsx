import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChartWorkbench, chartCsv } from "@/components/nlp/ChartWorkbench";

afterEach(cleanup);
const data = Array.from({ length: 120 }, (_, index) => ({ x: index, count: index * 3 }));
const columns = [
  { key: "x", label: "横轴" },
  { key: "count", label: "计数", series: true },
] as const;

it("keeps focus in the chart table pager when reaching its last and first pages", async () => {
  render(fixture());
  fireEvent.click(screen.getByRole("button", { name: "数据表" }));
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  fireEvent.click(next);
  expect(next).toBeDisabled();
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  fireEvent.click(previous);
  expect(previous).toBeDisabled();
  await waitFor(() => expect(next).toHaveFocus());
});
function fixture(onSelect = vi.fn(), activeTooltipIndex: number | string | null = 2) {
  return (
    <ChartWorkbench title="测试分布" help="测试说明" data={data} columns={[...columns]} onSelect={onSelect}>
      {({ data: rows, inspect, hidden }) => (
        <div>
          <output aria-label="实际绘制区间">
            {rows[0].x}–{rows.at(-1)!.x}
          </output>
          <button onClick={() => inspect({ activeTooltipIndex })}>检查第三个可见数据点</button>
          <output aria-label="隐藏系列">{[...hidden].join(",")}</output>
        </div>
      )}
    </ChartWorkbench>
  );
}
it.each([2, "2"])("maps index %s to original data and retains range and inspector across expansion", (index) => {
  const select = vi.fn();
  render(fixture(select, index));
  fireEvent.change(formControl(screen.getByLabelText("测试分布区间起点")), { target: { value: "40" } });
  fireEvent.change(formControl(screen.getByLabelText("测试分布区间终点")), { target: { value: "59" } });
  fireEvent.click(screen.getByText("检查第三个可见数据点"));
  expect(select).toHaveBeenLastCalledWith(42);
  expect(formControl(screen.getByLabelText("测试分布检查数据项"))).toHaveValue("42");
  fireEvent.click(screen.getByRole("button", { name: "展开测试分布" }));
  const dialog = screen.getByRole("dialog");
  expect(formControl(within(dialog).getByLabelText("实际绘制区间"))).toHaveTextContent("40–59");
  expect(formControl(within(dialog).getByLabelText("测试分布检查数据项"))).toHaveValue("42");
  fireEvent.click(within(dialog).getByRole("button", { name: "放大测试分布区间" }));
  expect(within(dialog).getByText("显示 39–48 / 120 项")).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(formControl(screen.getByLabelText("实际绘制区间"))).toHaveTextContent("38–47");
  expect(formControl(screen.getByLabelText("测试分布检查数据项"))).toHaveValue("42");
});
it.each([null, "", "-1", "2.5", "not-an-index", "120"])("ignores invalid chart selection index %s", (index) => {
  const select = vi.fn();
  render(fixture(select, index));
  fireEvent.click(screen.getByText("检查第三个可见数据点"));
  expect(select).not.toHaveBeenCalled();
});
it("supports series filtering, paginated data inspection, keyboard selectors and full reset", () => {
  const select = vi.fn();
  render(fixture(select));
  fireEvent.click(screen.getByRole("button", { name: "计数" }));
  expect(formControl(screen.getByLabelText("隐藏系列"))).toHaveTextContent("count");
  fireEvent.click(screen.getByRole("button", { name: "数据表" }));
  const tableRegion = screen.getByRole("region", { name: "测试分布数据表，可横向和纵向滚动" });
  expect(tableRegion).toHaveAttribute("tabindex", "0");
  expect(tableRegion).toHaveClass("focus-windows", "overflow-auto", "max-h-72");
  const table = within(tableRegion).getByRole("table", { name: "测试分布数据表" });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(3);
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(table).getByRole("rowheader", { name: "第 1 项" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  fireEvent.click(screen.getByRole("button", { name: "第 51 项" }));
  expect(select).toHaveBeenLastCalledWith(50);
  fireEvent.click(screen.getByRole("button", { name: "重置" }));
  expect(formControl(screen.getByLabelText("隐藏系列"))).toBeEmptyDOMElement();
  expect(formControl(screen.getByLabelText("测试分布检查数据项"))).toHaveValue("");
  expect(screen.getByRole("button", { name: "第 1 项" })).toBeInTheDocument();
});
it("exports raw numeric precision and CSV-safe strings", () => {
  expect(
    chartCsv(
      [{ x: -0.123456789, text: '=a,"b"\nrow' }],
      [
        { key: "x", label: "x" },
        { key: "text", label: "text" },
      ],
    ),
  ).toBe('\uFEFF"x","text"\r\n"-0.123456789","\'=a,""b""\nrow"');
});
it("keeps empty results usable", () => {
  render(
    <ChartWorkbench title="空图" help="无样本" data={[]} columns={[...columns]}>
      {() => null}
    </ChartWorkbench>,
  );
  expect(screen.getByText("当前分析没有可绘制的数据。")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "导出区间" })).toBeDisabled();
});
