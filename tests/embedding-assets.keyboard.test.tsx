import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { EmbeddingAssets } from "@/components/nlp/EmbeddingAssets";

const mocks = vi.hoisted(() => ({ removeEmbeddingModel: vi.fn() }));

vi.mock("@/components/nlp/EmbeddingModelsPanel", () => ({
  EmbeddingModelsPanel: ({ onDelete }: { onDelete: (plan: never) => void }) => (
    <button
      type="button"
      onClick={() =>
        onDelete({
          model: "sentence-transformers/all-MiniLM-L6-v2",
          files: ["config.json", "model.onnx", "tokenizer.json"],
          bytes: 1024,
        } as never)
      }
    >
      Open delete preview
    </button>
  ),
}));

vi.mock("@/lib/nlp-embedding-models", () => ({
  removeEmbeddingModel: mocks.removeEmbeddingModel,
  useEmbeddingModels: () => ({ loading: false, error: "", models: [] }),
  useEmbeddingOwner: () => null,
}));

vi.mock("@/lib/nlp-embedding-experiments", () => ({
  useEmbeddingLabTask: () => ({ running: false, detail: "", error: "", committing: false }),
  cancelEmbeddingLabTask: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false }));

afterEach(() => {
  cleanup();
  mocks.removeEmbeddingModel.mockReset();
});

it("exposes the full cache deletion preview as a keyboard-scrollable region", async () => {
  render(<EmbeddingAssets />);

  fireEvent.click(screen.getByRole("button", { name: "Open delete preview" }));

  const fileList = await screen.findByRole("region", { name: "将删除的 Embedding 缓存文件，可键盘滚动" });
  expect(fileList).toHaveAttribute("tabindex", "0");
  expect(fileList).toHaveClass("focus-windows");
  expect(fileList.querySelector("ul")).not.toBeNull();
  expect(fileList).toHaveTextContent("config.json");
  expect(fileList).toHaveTextContent("model.onnx");
  expect(fileList).toHaveTextContent("tokenizer.json");

  fileList.focus();
  expect(fileList).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(mocks.removeEmbeddingModel).not.toHaveBeenCalled();
});
