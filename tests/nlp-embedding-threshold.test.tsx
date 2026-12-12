import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmbeddingThresholdProfile } from "@/components/nlp/EmbeddingThresholdProfile";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";
import { thresholdProfile } from "./fixtures/embedding-threshold-data";

vi.mock("@/lib/nlp-vector-lab", () => ({ exportVectorText: vi.fn() }));
afterEach(cleanup);
const report = { collection: { id: "threshold" }, seed: 42, analysisMs: 1, thresholdProfile } as VectorAnalysis;
function metric(label: string) {
  return screen.getByRole("button", { name: `${label}说明` }).parentElement!.parentElement!;
}

it("links the cutoff and Top-K to counts, quantiles, zeros and per-anchor capped returns", () => {
  render(<EmbeddingThresholdProfile report={report} />);
  expect(metric("平均邻居数")).toHaveTextContent("60");
  expect(metric("平均返回数")).toHaveTextContent("6.6667");
  expect(metric("零邻居比例")).toHaveTextContent("33.3%");
  fireEvent.change(formControl(screen.getByLabelText("返回上限 Top-K")), { target: { value: "100" } });
  expect(metric("平均返回数")).toHaveTextContent("53.3333");
  expect(metric("凑够 K 条的比例")).toHaveTextContent("33.3%");
  fireEvent.change(screen.getByRole("slider", { name: /相似度阈值 ≥/ }), { target: { value: "181" } });
  expect(metric("平均邻居数")).toHaveTextContent("0");
  expect(metric("零邻居比例")).toHaveTextContent("100.0%");
  expect(screen.getByText(/未观测到命中/)).toBeInTheDocument();
  expect(screen.getByText(/相似度阈值 ≥ 0.81/)).toBeInTheDocument();
});

it("keeps threshold, K and rate view when opening and closing the workbench and exposes metric help", async () => {
  render(<EmbeddingThresholdProfile report={report} />);
  fireEvent.change(formControl(screen.getByLabelText("返回上限 Top-K")), { target: { value: "20" } });
  fireEvent.change(formControl(screen.getByLabelText("图表视图")), { target: { value: "rates" } });
  fireEvent.click(screen.getByRole("button", { name: "展开阈值—近邻数量" }));
  const dialog = screen.getByRole("dialog");
  expect(formControl(within(dialog).getByLabelText("返回上限 Top-K"))).toHaveValue("20");
  expect(formControl(within(dialog).getByLabelText("图表视图"))).toHaveValue("rates");
  fireEvent.change(within(dialog).getAllByRole("slider", { name: /相似度阈值 ≥/ })[0], { target: { value: "100" } });
  fireEvent.pointerEnter(within(dialog).getByRole("button", { name: "平均返回数说明" }));
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveTextContent("不能用 min(平均邻居数, K) 替代");
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("slider", { name: /相似度阈值 ≥/ })).toHaveValue("100");
  expect(formControl(screen.getByLabelText("返回上限 Top-K"))).toHaveValue("20");
});

it("marks incomplete strata, scope limits and impossible K directly and supports old reports", () => {
  const { rerender } = render(
    <EmbeddingThresholdProfile
      report={{
        ...report,
        thresholdProfile: {
          ...thresholdProfile,
          weighting: "uncoveredSample",
          baselineAvailable: false,
          candidateCount: 3,
        },
      }}
    />,
  );
  expect(screen.getAllByText(/不能视为全库期望/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/无法凑够当前 K/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/随机配对背景不适用/).length).toBeGreaterThan(0);
  rerender(<EmbeddingThresholdProfile report={{ ...report, thresholdProfile: undefined }} />);
  expect(screen.getByText(/重新分析向量库后显示/)).toBeInTheDocument();
});

it("exports current numeric rates and the selected K alongside the count curves", async () => {
  const { exportVectorText } = await import("@/lib/nlp-vector-lab");
  render(<EmbeddingThresholdProfile report={report} />);
  fireEvent.change(formControl(screen.getByLabelText("返回上限 Top-K")), { target: { value: "100" } });
  fireEvent.click(screen.getByRole("button", { name: "导出区间" }));
  const csv = vi.mocked(exportVectorText).mock.calls.at(-1)?.[0];
  expect(csv).toContain('"返回上限 K"');
  expect(csv).toContain(
    '"0.8","60","60","120","53.333333333333336","60","0.3333333333333333","0.3333333333333333","100","10000"',
  );
});
