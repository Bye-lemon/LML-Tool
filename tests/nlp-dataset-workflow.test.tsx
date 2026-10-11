import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import DatasetLabPage from "@/pages/nlp/DatasetLabPage";
import { setDatasetFiles, useNlpDataset } from "@/lib/nlp-dataset";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { projectDatasetColumn } from "@/lib/nlp-dataset-columns";
import { evaluateGeneration } from "@/lib/nlp-generation-metrics";
import { runGenerationMetrics } from "@/lib/nlp-generation-client";
vi.mock("@/lib/nlp-generation-client", () => ({
  runGenerationMetrics: vi.fn(async (pairs, settings) => evaluateGeneration(pairs, settings)),
}));
beforeAll(async () => {
  // Load the real lazy analysis before measuring interaction waits.
  await import("@/components/nlp/GenerationEvaluation");
}, 60_000);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("projects two columns by original row identity, preserving missing records and ignoring unrelated field errors", () => {
  setDatasetFiles("columns-test", [
    {
      data: parseTextCorpus(
        "pair.jsonl",
        '{"id":1,"before":"a","after":"b"}\n{"id":2,"after":"c"}\n{"id":3,"before":"d","after":"e"}',
      ),
      field: "id",
      idField: "",
      groupField: "",
    },
  ]);
  const { result } = renderHook(() => useNlpDataset("columns-test"));
  const a = projectDatasetColumn(result.current, "before"),
    b = projectDatasetColumn(result.current, "after");
  expect(a.records.map((row) => row.id)).toEqual(b.records.map((row) => row.id));
  expect(a.records).toHaveLength(3);
  expect(a.records[1].text).toBeNull();
  expect(a.records[1].error).toBeTruthy();
  expect(a.records[0].error).toBeNull();
  expect(b.records[0].error).toBeNull();
  expect(a.records[2].text).toBe("d");
  expect(a.manifest.fingerprint).not.toBe(b.manifest.fingerprint);
});

it("walks the three steps, previews eight records, computes scores and retains them across analysis changes", async () => {
  setDatasetFiles("/nlp/datasets", []);
  render(
    <MemoryRouter initialEntries={["/nlp/datasets"]}>
      <DatasetLabPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: /1\s*准备数据/ }));
  expect(screen.getByRole("button", { name: "下一步：选择分析" })).toBeDisabled();
  act(() =>
    setDatasetFiles("/nlp/datasets", [
      {
        data: parseTextCorpus(
          "test.jsonl",
          Array.from({ length: 8 }, (_, i) =>
            JSON.stringify({
              text: `样本 ${i + 1} 使用 Qwen3。`,
              before: "a b c d",
              after: "a b c e",
              prediction: "a b c d",
              reference: "a b c d",
            }),
          ).join("\n"),
        ),
        field: "text",
        idField: "",
        groupField: "",
      },
    ]),
  );
  expect(screen.getAllByText(/^样本 \d 使用 Qwen3。$/)).toHaveLength(8);
  const previewRegion = screen.getByRole("region", { name: "分析数据集入选记录预览，可横向和纵向滚动" });
  expect(previewRegion).toHaveAttribute("tabindex", "0");
  expect(previewRegion).toHaveClass("focus-windows", "overflow-auto");
  const previewTable = screen.getByRole("table", { name: "分析数据集入选记录预览" });
  expect(screen.getAllByRole("columnheader").every((header) => header.getAttribute("scope") === "col")).toBe(true);
  expect(screen.getByRole("rowheader", { name: "test.jsonl:1" })).toBeInTheDocument();
  expect(previewRegion.contains(previewTable)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "下一步：选择分析" }));
  expect(screen.queryByRole("button", { name: "模式匹配评测" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "BLEU / ROUGE" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：配置与计算" }));
  fireEvent.click(await screen.findByRole("button", { name: "计算 BLEU / ROUGE" }));
  await waitFor(() => expect(screen.getByText(/成功 8 · 未计分 0/)).toBeInTheDocument());
  const scoreRegion = screen.getByRole("region", { name: "逐行生成评分，可键盘滚动" });
  expect(scoreRegion).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("table", { name: "逐行生成评分" }).parentElement).toBe(scoreRegion);
  scoreRegion.focus();
  expect(scoreRegion).toHaveFocus();
  expect(runGenerationMetrics).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "更换分析" }));
  fireEvent.click(screen.getByRole("button", { name: "逐行文本对比" }));
  fireEvent.click(screen.getByRole("button", { name: "BLEU / ROUGE" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：配置与计算" }));
  await waitFor(() => expect(screen.getByText(/成功 8 · 未计分 0/)).toBeInTheDocument());
  act(() =>
    setDatasetFiles("/nlp/datasets", [
      {
        data: parseTextCorpus("numeric-id.jsonl", '{"id":1,"prediction":"a b c d","reference":"a b c d"}'),
        field: "id",
        idField: "",
        groupField: "",
      },
    ]),
  );
  expect(screen.getByText(/输入或参数已变化/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "计算 BLEU / ROUGE" }));
  await waitFor(() => expect(screen.getByText(/成功 1 · 未计分 0/)).toBeInTheDocument());
});
