import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UnicodeDataset } from "@/components/nlp/UnicodeDataset";
import { setDatasetFiles } from "@/lib/nlp-dataset";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { analyzeUnicodeDataset } from "@/lib/nlp-unicode-dataset";
import { NlpResourceScope, getNlpResourceSnapshot } from "@/lib/nlp-resources";

let pending: { worker: TestWorker; request: Parameters<typeof analyzeUnicodeDataset> } | null = null;
class TestWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror = null;
  terminate = vi.fn();
  postMessage(value: {
    records: Parameters<typeof analyzeUnicodeDataset>[0];
    manifest: Parameters<typeof analyzeUnicodeDataset>[1];
  }) {
    pending = { worker: this, request: [value.records, value.manifest] };
  }
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("keeps dataset analysis across navigation, drills into original text, and labels stale reports", async () => {
  vi.stubGlobal("Worker", TestWorker);
  setDatasetFiles("/nlp/unicode", [
    {
      data: parseTextCorpus("unicode.jsonl", '{"id":1,"text":"Ａ"}\n{"id":2,"text":"A"}'),
      field: "text",
      idField: "id",
      groupField: "",
    },
  ]);
  const inspect = vi.fn();
  const tree = (
    <NlpResourceScope path="/nlp/unicode">
      <UnicodeDataset onInspect={inspect} />
    </NlpResourceScope>
  );
  const first = render(tree);
  fireEvent.click(screen.getByRole("button", { name: "分析数据集" }));
  expect(screen.getByRole("status")).toHaveTextContent("切换页面后继续运行");
  first.unmount();
  expect(pending!.worker.terminate).not.toHaveBeenCalled();
  await act(async () => {
    const { worker, request } = pending!;
    worker.onmessage?.({ data: { result: analyzeUnicodeDataset(...request) } } as MessageEvent);
  });
  render(tree);
  expect(await screen.findByText("规范化影响与碰撞")).toBeInTheDocument();
  const detailRegion = screen.getByRole("region", { name: "Unicode 逐条诊断列表，可滚动查看" });
  const detailTable = within(detailRegion).getByRole("table", { name: "Unicode 逐条诊断" });
  expect(detailRegion).toHaveAttribute("tabindex", "0");
  expect(detailRegion).toHaveClass("max-h-[32rem]", "focus-windows");
  expect(
    within(detailTable)
      .getAllByRole("columnheader")
      .every((cell) => cell.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(detailTable).getAllByRole("rowheader")).toHaveLength(2);
  const distributionRegion = screen.getByRole("region", { name: "Unicode 字符分布列表，可滚动查看" });
  const distributionTable = within(distributionRegion).getByRole("table", { name: "Unicode 字符分布" });
  expect(distributionRegion).toHaveAttribute("tabindex", "0");
  expect(within(distributionTable).getAllByRole("columnheader")).toHaveLength(5);
  expect(within(distributionTable).getAllByRole("rowheader").length).toBeGreaterThan(0);
  fireEvent.click(screen.getAllByRole("button", { name: "检查原文" })[0]);
  expect(inspect).toHaveBeenCalledWith("Ａ");
  fireEvent.change(formControl(screen.getByLabelText("Unicode 检查数据集 1 文本字段")), { target: { value: "id" } });
  expect(screen.getByText(/当前输入或采样设置已变化/)).toBeInTheDocument();
  await waitFor(() =>
    expect(
      getNlpResourceSnapshot().resources.find((resource) => resource.source === "Unicode 数据集诊断报告")?.description,
    ).toContain("历史"),
  );
});
