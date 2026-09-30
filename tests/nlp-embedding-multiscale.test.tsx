import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmbeddingMultiscaleProfile } from "@/components/nlp/EmbeddingMultiscaleProfile";
import { row, report } from "./fixtures/embedding-multiscale-data";

afterEach(cleanup);

it("exposes bounded multiscale statistics and source rows as separate keyboard scroll regions", () => {
  render(<EmbeddingMultiscaleProfile report={report} />);
  for (const label of ["多 K 当前统计", "多 K 语料明细"]) {
    const table = screen.getByRole("table", { name: label });
    const region = screen.getByRole("region", { name: `${label}，可键盘滚动` });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("focus-windows", "overflow-auto");
    expect(table.parentElement).toBe(region);
    expect(within(table).getAllByRole("rowheader").length).toBeGreaterThan(0);
    region.focus();
    expect(region).toHaveFocus();
  }
});

it("retains navigation focus at the endpoints of the multiscale source rows", async () => {
  const dense = {
    ...report,
    multiscaleProfile: {
      ...report.multiscaleProfile!,
      rows: [{ ...row, anchors: Array.from({ length: 21 }, (_, i) => ({ ...row.anchors[0], line: i + 1 })) }],
    },
  };
  render(<EmbeddingMultiscaleProfile report={dense} />);
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  expect(screen.getByRole("table", { name: "多 K 语料明细" })).toHaveTextContent("21");
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
});
it("switches K statistics and maps tail and hub selections to original source lines", () => {
  const select = vi.fn();
  render(<EmbeddingMultiscaleProfile report={report} onSelectLines={select} />);
  const stats = screen.getByRole("table", { name: "多 K 当前统计" });
  expect(stats).toHaveTextContent("25.00%");
  expect(stats).toHaveTextContent("[0.6000, 0.8000]");
  fireEvent.change(formControl(screen.getByLabelText("诊断邻居数量 K")), { target: { value: "10" } });
  expect(stats).toHaveTextContent("40.00%");
  expect(stats).toHaveTextContent("[0.4000, 0.6000]");
  fireEvent.change(formControl(screen.getByLabelText("多 K 复核范围")), { target: { value: "p005" } });
  fireEvent.click(screen.getByRole("button", { name: "选择当前复核范围" }));
  expect(select).toHaveBeenLastCalledWith([7]);
  fireEvent.change(formControl(screen.getByLabelText("多 K 复核范围")), { target: { value: "hubs" } });
  fireEvent.click(screen.getByRole("button", { name: "选择当前复核范围" }));
  expect(select).toHaveBeenLastCalledWith([42, 7, 99]);
});

it("preserves K while expanding a chart and changes views without stale series", () => {
  render(<EmbeddingMultiscaleProfile report={report} />);
  fireEvent.change(formControl(screen.getByLabelText("诊断邻居数量 K")), { target: { value: "10" } });
  fireEvent.change(formControl(screen.getByLabelText("多 K 诊断图表")), { target: { value: "rates" } });
  fireEvent.click(screen.getByRole("button", { name: "展开多 K 分析图" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "P0.5" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
  expect(formControl(screen.getByLabelText("诊断邻居数量 K"))).toHaveValue("10");
  fireEvent.change(formControl(screen.getByLabelText("多 K 诊断图表")), { target: { value: "entropy" } });
  expect(screen.getByRole("button", { name: "归一化邻域熵" })).toHaveAttribute("aria-pressed", "true");
});

it("explains unavailable confidence, missing labels, zero MAD and old reports", () => {
  const { rerender } = render(
    <EmbeddingMultiscaleProfile
      report={{
        ...report,
        multiscaleProfile: {
          ...report.multiscaleProfile!,
          ciUnavailableReason: "已分析全部候选",
          rows: [{ ...row, densityMeanCi: null }],
        },
        structure: { ...report.structure, purity: [] },
      }}
    />,
  );
  expect(screen.getByText(/置信区间不适用：已分析全部候选/)).toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("多 K 复核范围")), { target: { value: "mad" } });
  expect(screen.getByText("MAD 为零，稳健异常不适用。")).toBeInTheDocument();
  rerender(<EmbeddingMultiscaleProfile report={{ ...report, multiscaleProfile: undefined }} />);
  expect(screen.getByText(/重新分析向量库后显示/)).toBeInTheDocument();
});
