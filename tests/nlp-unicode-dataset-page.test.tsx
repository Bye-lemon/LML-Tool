import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import UnicodePage from "@/pages/nlp/UnicodePage";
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
  const tree = (
    <NlpResourceScope path="/nlp/unicode">
      <UnicodePage />
    </NlpResourceScope>
  );
  const first = render(tree);
  fireEvent.click(screen.getByRole("button", { name: "数据集" }));
  fireEvent.click(screen.getByRole("button", { name: "分析数据集" }));
  expect(screen.getByRole("status")).toHaveTextContent("切换页面后继续运行");
  first.unmount();
  expect(pending!.worker.terminate).not.toHaveBeenCalled();
  await act(async () => {
    const { worker, request } = pending!;
    worker.onmessage?.({ data: { result: analyzeUnicodeDataset(...request) } } as MessageEvent);
  });
  render(tree);
  expect(screen.getByRole("button", { name: "数据集" })).toHaveAttribute("aria-pressed", "true");
  expect(await screen.findByText("规范化影响与碰撞")).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "检查原文" })[0]);
  expect(screen.getByLabelText("输入文本")).toHaveValue("Ａ");
  fireEvent.click(screen.getByRole("button", { name: "数据集" }));
  fireEvent.change(screen.getByLabelText("Unicode 检查数据集 1 文本字段"), { target: { value: "id" } });
  expect(screen.getByText(/当前输入或采样设置已变化/)).toBeInTheDocument();
  await waitFor(() =>
    expect(
      getNlpResourceSnapshot().resources.find((resource) => resource.source === "Unicode 数据集诊断报告")?.description,
    ).toContain("历史"),
  );
  fireEvent.click(screen.getByRole("button", { name: "单样本" }));
});
