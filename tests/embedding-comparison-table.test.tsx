import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { EmbeddingComparison } from "@/components/nlp/EmbeddingComparison";
import type { EmbeddingConfig, EmbeddingResult } from "@/lib/nlp-embedding";
import type { useEmbeddingTask } from "@/lib/nlp-embedding-client";

const mocks = vi.hoisted(() => ({ task: null as ReturnType<typeof useEmbeddingTask> | null }));
vi.mock("@/lib/nlp-embedding-client", () => ({
  useEmbeddingTask: () => mocks.task,
  cancelEmbedding: vi.fn(),
  startEmbedding: vi.fn(),
}));
vi.mock("@/lib/nlp-embedding-models", () => ({
  getEmbeddingModelOptions: () => [],
  useEmbeddingModels: () => ({ models: [], loading: false, error: "" }),
  useEmbeddingOwner: () => "",
}));
afterEach(cleanup);
it("keeps source pair inspection in a semantic keyboard-scrollable cosine matrix", async () => {
  const config: EmbeddingConfig = {
    model: "fixture",
    source: "hf-mirror",
    mode: "symmetric",
    units: "lines",
    allowTruncation: false,
    offline: true,
    executionDevice: "CPU",
  };
  const unit = (text: string, index: number) => ({
    text,
    index,
    tokens: 2,
    usedTokens: 2,
    inputIds: [1, 2],
    encodedText: text,
    vector: [1, 0],
  });
  const result: EmbeddingResult = {
    schemaVersion: 1,
    config,
    revision: "fixture",
    runtime: "fixture",
    dtype: "q8",
    pooling: "mean",
    normalized: true,
    batchSize: 1,
    dimensions: 2,
    effectiveMaxTokens: 512,
    truncationSide: "right",
    leftPrefix: "",
    rightPrefix: "",
    inferenceMs: 1,
    left: [unit("左甲", 0), unit("左乙", 1)],
    right: [unit("右甲", 0), unit("右乙", 1)],
    matrix: [
      [1, 0.5],
      [0.2, 0.8],
    ],
    createdAt: "fixture",
  };
  mocks.task = {
    status: "done",
    detail: "",
    error: "",
    input: { left: "左甲\n左乙", right: "右甲\n右乙", config },
    result,
  };
  render(<EmbeddingComparison left="左甲\n左乙" right="右甲\n右乙" />);
  const region = screen.getByRole("region", { name: "逐行余弦相似度，可横向滚动" });
  const table = screen.getByRole("table", { name: "逐行余弦相似度" });
  expect(table.parentElement).toBe(region);
  expect(region).toHaveAttribute("tabindex", "0");
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((h) => h.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((h) => h.textContent),
  ).toEqual(["A1", "A2"]);
  await userEvent.click(within(table).getByRole("button", { name: "比较 A2 与 B2，余弦 0.8000" }));
  expect(screen.getByText("左乙", { selector: "pre.max-h-48" })).toBeInTheDocument();
  expect(screen.getByText("右乙", { selector: "pre.max-h-48" })).toBeInTheDocument();
});
