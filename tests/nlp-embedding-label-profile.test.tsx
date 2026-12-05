import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmbeddingLabelDiagnostics } from "@/components/nlp/EmbeddingLabelDiagnostics";
import { Metric } from "@/components/nlp/VectorMetric";
import { VectorAnalysisCharts } from "@/components/nlp/VectorCharts";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";
import { labelDataset, labelProfile } from "./fixtures/embedding-label-profile-data";

afterEach(cleanup);
const report = {
  collection: labelDataset.collection,
  seed: 42,
  analysisMs: 1,
  k: 1,
  options: { groupField: "label" },
  labelProfile,
} as VectorAnalysis;

it("retains the grouped diagnostic pager focus after reaching either endpoint", async () => {
  const dense = {
    ...report,
    labelProfile: {
      ...labelProfile,
      groups: Array.from({ length: 51 }, (_, i) => ({ ...labelProfile.groups[0], label: `group-${i}` })),
    },
  };
  render(<EmbeddingLabelDiagnostics report={dense} onSelectLines={vi.fn()} />);
  fireEvent.click(screen.getByText("分组明细 · 51 组"));
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
});

it("selects original source lines by label and keeps conflicting text as a review action", () => {
  const select = vi.fn();
  const before = JSON.stringify(labelDataset);
  render(<EmbeddingLabelDiagnostics report={report} dataset={labelDataset} onSelectLines={select} />);
  const region = screen.getByRole("region", { name: "分组邻域诊断明细滚动区域", hidden: true });
  expect(region).toHaveAttribute("tabindex", "0");
  const table = screen.getByRole("table", { name: "分组邻域诊断明细", hidden: true });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(10);
  expect(within(table).getAllByRole("rowheader")).toHaveLength(2);
  fireEvent.click(within(table).getByRole("button", { name: "A", hidden: true }));
  expect(select).toHaveBeenLastCalledWith([1, 3, 7]);
  fireEvent.click(screen.getByRole("button", { name: /record-9/ }));
  expect(select).toHaveBeenLastCalledWith([9]);
  expect(JSON.stringify(labelDataset)).toBe(before);
  expect(screen.getByText(/结构诊断不将 label 当作检索相关性/)).toBeInTheDocument();
  const conflicts = screen.getByRole("region", { name: "同文异组记录列表滚动区域" });
  expect(conflicts).toHaveAttribute("tabindex", "0");
  expect(within(conflicts).getAllByRole("listitem")).toHaveLength(labelProfile.conflicts.length);
});
it("explains meaning, retrieval implications and limits from each metric help button", async () => {
  render(<Metric label="校正后的纯度" metric="purityGap" value={0.25} />);
  fireEvent.pointerEnter(screen.getByRole("button", { name: "校正后的纯度说明" }));
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveTextContent("含义：");
  expect(tooltip).toHaveTextContent("检索影响：");
  expect(tooltip).toHaveTextContent("解读边界：");
  expect(tooltip).toHaveTextContent("不证明业务检索有效");
});
it("shows a bounded set of groups with explicit scope, filtering and empty-state behavior", () => {
  const groups = Array.from({ length: 30 }, (_, i) => ({
    ...labelProfile.groups[0],
    label: `group-${i}`,
    total: 30 - i,
  }));
  render(
    <EmbeddingLabelDiagnostics
      report={{ ...report, labelProfile: { ...labelProfile, groups } }}
      onSelectLines={vi.fn()}
    />,
  );
  expect(screen.getByText(/24 \/ 30 组/)).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "筛选诊断分组" }), { target: { value: "no-such-group" } });
  expect(screen.getAllByText("当前分析没有可绘制的数据。")).toHaveLength(2);
  expect(screen.getByRole("button", { name: /record-9/ })).toBeDisabled();
});
it("provides explicit reanalysis guidance for older reports", () => {
  render(<EmbeddingLabelDiagnostics report={{ ...report, labelProfile: undefined }} onSelectLines={vi.fn()} />);
  expect(screen.getByText(/重新分析向量库/)).toBeInTheDocument();
});
it("covers every chart and card with help, and renders optional extended values without fake zeros", () => {
  const value = {
    ...report,
    sampleCount: 4,
    pairCount: 6,
    global: {
      cosine: null,
      cosineHistogram: [],
      spectrum: [],
      pc1: null,
      d90: null,
      d95: null,
      d99: null,
      effectiveRank: null,
      isotropy: null,
    },
    local: {
      density: null,
      densityHistogram: [],
      hubHistogram: [],
      lorenz: [],
      gini: null,
      top1Share: null,
      outlierRate: null,
      outlierThreshold: null,
    },
    structure: {
      intra: null,
      inter: null,
      intraPairs: 0,
      interPairs: 0,
      gap: null,
      purity: [],
      intraHistogram: [],
      interHistogram: [],
    },
    projection: { points: [] },
  } as unknown as VectorAnalysis;
  render(<VectorAnalysisCharts report={value} />);
  const titles = [
    "随机余弦分布",
    "PCA 谱与累计解释方差",
    "KNN 密度与离群分布",
    "Hubness 分布",
    "Hubness Lorenz 曲线",
    "分组内 / 组间相似度",
    "邻域纯度随 K 变化",
    "邻域标签熵随 K 变化",
    "近邻相似度随 K 变化",
  ];
  for (const title of titles) {
    expect(screen.getByRole("button", { name: `${title}说明` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `展开${title}` })).toBeInTheDocument();
  }
  for (const label of [
    "随机余弦均值",
    "第一主成分解释方差",
    "有效维度 D95",
    "组内内聚度",
    "组间相似度",
    "分离间隔（组内 − 组间）",
  ]) {
    expect(screen.getByRole("button", { name: `${label}说明` })).toBeInTheDocument();
  }
});
