import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TextDiffPage from "@/pages/nlp/TextDiffPage";
import { setNlpText } from "@/lib/nlp-workspace";
import { SingleGenerationEvaluation } from "@/components/nlp/SingleGenerationEvaluation";
import { evaluateGeneration } from "@/lib/nlp-generation-metrics";
import { runGenerationMetrics } from "@/lib/nlp-generation-client";
vi.mock("@/lib/nlp-generation-client", () => ({
  runGenerationMetrics: vi.fn(async (pairs, settings) => evaluateGeneration(pairs, settings)),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("scores A as candidate and B as reference, retains scores across tabs and marks changed inputs", async () => {
  setNlpText("a b c d");
  render(<TextDiffPage />);
  expect(screen.queryByRole("link", { name: "数据集实验室" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("文本 B"), { target: { value: "a b c d" } });
  fireEvent.click(screen.getByRole("tab", { name: "BLEU / ROUGE" }));
  fireEvent.click(screen.getByRole("button", { name: "计算 BLEU / ROUGE" }));
  await waitFor(() => expect(screen.getAllByText("100.00")).toHaveLength(4));
  expect(vi.mocked(runGenerationMetrics).mock.calls[0][0]).toEqual([
    { id: "single", candidate: "a b c d", reference: "a b c d" },
  ]);
  fireEvent.click(screen.getByRole("tab", { name: "对齐差异" }));
  fireEvent.click(screen.getByRole("tab", { name: "BLEU / ROUGE" }));
  expect(screen.getAllByText("100.00")).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("文本 B"), { target: { value: "different" } });
  expect(screen.getByText(/以下为历史评分/)).toBeInTheDocument();
});
it("aborts changed-input work and ignores a late result", async () => {
  let resolve!: (value: ReturnType<typeof evaluateGeneration>) => void;
  vi.mocked(runGenerationMetrics).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const view = render(<SingleGenerationEvaluation candidate="abcd" reference="abcd" />);
  fireEvent.click(screen.getByRole("button", { name: "计算 BLEU / ROUGE" }));
  const signal = vi.mocked(runGenerationMetrics).mock.calls[0][2];
  view.rerender(<SingleGenerationEvaluation candidate="changed" reference="abcd" />);
  expect(signal.aborted).toBe(true);
  resolve(
    evaluateGeneration([{ id: "single", candidate: "abcd", reference: "abcd" }], {
      order: 4,
      lowercase: false,
      tokenization: "character",
    }),
  );
  await waitFor(() => expect(screen.queryByText("100.00")).not.toBeInTheDocument());
});
