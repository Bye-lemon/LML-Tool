import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { formControl } from "./helpers/form-control";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { EmbeddingProfileDetails } from "@/components/nlp/EmbeddingProfileDetails";
import { VectorNeighborhoodTable } from "@/components/nlp/VectorCharts";
import { RetrievalDiagnostics } from "@/components/nlp/RetrievalDiagnostics";
import { RetrievalJudgments } from "@/components/nlp/RetrievalJudgments";
import { RetrievalSensitivity } from "@/components/nlp/RetrievalSensitivity";
import { RETRIEVAL_STRATEGIES } from "@/lib/nlp-retrieval-explorer";
import { vectorReport, retrievalReport, retrievalDocuments, retrievalActive } from "./fixtures/diagnostic-tables-data";

afterEach(cleanup);
it("does not add an empty changed-query table to keyboard navigation", () => {
  render(
    <RetrievalSensitivity
      report={retrievalReport}
      strategies={RETRIEVAL_STRATEGIES}
      category=""
      active={retrievalReport.parameterSets![0].id}
      onSelect={vi.fn()}
      onQuery={vi.fn()}
    />,
  );
  expect(screen.getByRole("region", { name: "参数变化 Query，可键盘滚动" })).not.toHaveAttribute("tabindex");
});
function assertTableRegion(name: string, axis: "both" | "horizontal" = "both") {
  const table = screen.getByRole("table", { name });
  const region = screen.getByRole("region", { name: `${name}，可${axis === "horizontal" ? "横向" : "键盘"}滚动` });
  expect(table.parentElement).toBe(region);
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("focus-windows", axis === "horizontal" ? "overflow-x-auto" : "overflow-auto");
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((h) => h.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(
    within(table)
      .getAllByRole("rowheader")
      .every((h) => h.getAttribute("scope") === "row"),
  ).toBe(true);
  region.focus();
  expect(region).toHaveFocus();
  return table;
}
it("makes expanded vector statistics scrollable without a nested anonymous table wrapper", async () => {
  render(<EmbeddingProfileDetails report={vectorReport} />);
  await userEvent.click(screen.getByText("分布分位数、谱集中度与低密度统计"));
  assertTableRegion("扩展向量统计");
});
it("keeps neighborhood sorting and source-line selection inside a keyboard scroll region", async () => {
  const select = vi.fn();
  render(<VectorNeighborhoodTable report={vectorReport} onSelect={select} />);
  const table = assertTableRegion("邻域样本明细");
  expect(within(table).getAllByRole("rowheader")).toHaveLength(20);
  await userEvent.click(screen.getByRole("button", { name: "低密度 / 离群点" }));
  await userEvent.click(within(table).getByRole("button", { name: "1" }));
  expect(select).toHaveBeenLastCalledWith(1);
});
it("exposes rank, score and per-term comparison tables with direct keyboard scroll access", () => {
  render(
    <RetrievalDiagnostics
      query={retrievalReport.queries[0]}
      baseline={retrievalReport.queries[0].result}
      strategies={RETRIEVAL_STRATEGIES}
      topK={20}
      rrfConstant={60}
      documents={retrievalDocuments}
    />,
  );
  assertTableRegion("三路排名差异");
  assertTableRegion("文档评分对照", "horizontal");
  assertTableRegion("逐词贡献对照", "horizontal");
});
it("retains document judging and lock state in semantic scrollable tables", async () => {
  const judge = vi.fn();
  const props = {
    query: retrievalReport.queries[0],
    baseline: retrievalReport.queries[0].result,
    strategies: RETRIEVAL_STRATEGIES,
    topK: 20,
    documents: retrievalDocuments,
    onJudge: judge,
  };
  const view = render(<RetrievalJudgments {...props} locked={false} />);
  assertTableRegion("Top-K 标注覆盖", "horizontal");
  assertTableRegion("优先补标列表");
  fireEvent.change(formControl(screen.getByLabelText("标注 document-02")), { target: { value: "2" } });
  expect(judge).toHaveBeenLastCalledWith("document-02", "2");
  view.rerender(<RetrievalJudgments {...props} locked />);
  expect(screen.getByRole("combobox", { name: "标注 document-02" })).toBeDisabled();
});
it("keeps parameter and query linking available from the two sensitivity table regions", async () => {
  const select = vi.fn(),
    query = vi.fn();
  render(
    <RetrievalSensitivity
      report={retrievalReport}
      strategies={RETRIEVAL_STRATEGIES}
      category=""
      active={retrievalActive}
      onSelect={select}
      onQuery={query}
    />,
  );
  const heatmap = assertTableRegion("BM25 参数热力图", "horizontal");
  const queries = assertTableRegion("参数变化 Query");
  await userEvent.click(within(heatmap).getByRole("button", { name: "参数 k1=1.2 b=0.75 RRF=60" }));
  expect(select).toHaveBeenCalledOnce();
  await userEvent.click(within(queries).getByRole("button", { name: /^query-1 ·/ }));
  expect(query).toHaveBeenLastCalledWith("query-1");
});
