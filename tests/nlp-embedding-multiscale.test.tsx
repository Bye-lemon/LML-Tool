import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmbeddingMultiscaleProfile } from "@/components/nlp/EmbeddingMultiscaleProfile";
import { row, report } from "./fixtures/embedding-multiscale-data";

afterEach(cleanup);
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
