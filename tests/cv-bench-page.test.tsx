import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CvBenchPage from "@/pages/CvBenchPage";
import { resetVisualWorkspace } from "@/lib/visual/workspace";

const mocks = vi.hoisted(() => ({
  readA: vi.fn(),
  readB: vi.fn(),
  download: vi.fn(),
  process: vi.fn(),
  encode: vi.fn(),
}));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => false }));
vi.mock("@/lib/visual/processing", () => ({ processVisualImage: mocks.process }));
vi.mock("@/hooks/useVisualPipelinePreview", () => ({
  useVisualPipelinePreview: (source: ImageData | null) => ({
    result: source,
    preview: source,
    computing: false,
    error: null,
    progress: null,
  }),
}));
vi.mock("@/lib/visual/image-io", async (original) => ({
  ...(await original<typeof import("@/lib/visual/image-io")>()),
  decodeImageBytes: async (bytes: Uint8Array) => ({
    imageData: new ImageData(new Uint8ClampedArray([bytes[0], 0, 0, 255]), 1, 1),
  }),
  downloadBytes: mocks.download,
  imageDataToPngBytes: mocks.encode,
}));
vi.mock("@/components/visual/VisualImageDropzone", () => ({
  VisualImageDropzone: ({ onFiles }: { onFiles: (files: File[]) => void }) => (
    <button
      onClick={() =>
        onFiles([
          { name: "first.png", arrayBuffer: mocks.readA } as unknown as File,
          { name: "second.png", arrayBuffer: mocks.readB } as unknown as File,
        ])
      }
    >
      加载测试图片
    </button>
  ),
}));
vi.mock("@/components/visual/VisualComparePreview", () => ({
  VisualComparePreview: ({ after }: { after: ImageData | null }) => (
    <div data-testid="preview">{after?.data[0] ?? "empty"}</div>
  ),
}));
vi.mock("@/components/visual/VisualParamRow", () => ({ VisualParamRow: () => null }));

beforeEach(() => {
  resetVisualWorkspace();
  vi.clearAllMocks();
  mocks.readA.mockResolvedValue(new Uint8Array([10]).buffer);
  mocks.readB.mockResolvedValue(new Uint8Array([200]).buffer);
  mocks.process.mockImplementation(async (image: ImageData) => image);
  mocks.encode.mockImplementation(async (image: ImageData) => new Uint8Array([image.data[0]]));
});
afterEach(() => {
  cleanup();
  resetVisualWorkspace();
});

describe("CV bench image queue", () => {
  it("keeps files lazy, decodes only the selected item and exports its full result", async () => {
    render(<CvBenchPage />);
    fireEvent.click(screen.getByText("加载测试图片"));
    await waitFor(() => expect(screen.getByTestId("preview")).toHaveTextContent("10"));
    expect(mocks.readA).toHaveBeenCalledOnce();
    expect(mocks.readB).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "下一张图片" }));
    await waitFor(() => expect(screen.getByTestId("preview")).toHaveTextContent("200"));
    expect(mocks.readB).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "导出结果" }));
    await waitFor(() =>
      expect(mocks.download).toHaveBeenCalledWith(new Uint8Array([200]), "image/png", "result_second.png"),
    );
  });

  it("cancels an active batch without decoding its next file", async () => {
    mocks.process.mockImplementation(
      (_image, _pipeline, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new DOMException("已取消", "AbortError")), {
            once: true,
          });
        }),
    );
    render(<CvBenchPage />);
    fireEvent.click(screen.getByText("加载测试图片"));
    await waitFor(() => expect(screen.getByTestId("preview")).toHaveTextContent("10"));
    fireEvent.click(screen.getByRole("button", { name: "导出全部结果" }));
    await waitFor(() => expect(mocks.process).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "取消处理" }));
    await waitFor(() => expect(screen.getByText("已取消批量导出，已完成的文件保留")).toBeInTheDocument());
    expect(mocks.readB).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });
});
