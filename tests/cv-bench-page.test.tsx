import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CvBenchPage from "@/pages/CvBenchPage";
import { resetVisualWorkspace } from "@/lib/visual/workspace";
import { formControl } from "./helpers/form-control";

const mocks = vi.hoisted(() => ({
  readA: vi.fn(),
  readB: vi.fn(),
  readC: vi.fn(),
  batchReads: [vi.fn(), vi.fn(), vi.fn()],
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
    <div>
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
      <button
        onClick={() =>
          onFiles(
            ["first.png", "second.png", "third.png"].map(
              (name, i) => ({ name, arrayBuffer: mocks.batchReads[i] }) as unknown as File,
            ),
          )
        }
      >
        加载三张测试图片
      </button>
    </div>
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
  mocks.readC.mockResolvedValue(new Uint8Array([120]).buffer);
  mocks.batchReads[0] = mocks.readA;
  mocks.batchReads[1] = mocks.readB;
  mocks.batchReads[2] = mocks.readC;
  mocks.download.mockResolvedValue(true);
  mocks.process.mockImplementation(async (image: ImageData) => image);
  mocks.encode.mockImplementation(async (image: ImageData) => new Uint8Array([image.data[0]]));
});
afterEach(() => {
  cleanup();
  resetVisualWorkspace();
});

describe("CV bench image queue", () => {
  it("keeps focus on an available queue button after reaching either image boundary", async () => {
    render(<CvBenchPage />);
    fireEvent.click(screen.getByText("加载测试图片"));
    await waitFor(() => expect(screen.getByTestId("preview")).toHaveTextContent("10"));
    const next = screen.getByRole("button", { name: "下一张图片" });
    const previous = screen.getByRole("button", { name: "上一张图片" });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(previous).toHaveFocus());
    expect(next).toBeDisabled();
    fireEvent.click(previous);
    await waitFor(() => expect(next).toHaveFocus());
    expect(previous).toBeDisabled();
  });
  it("names the operation type selector and adds the chosen operation", () => {
    render(<CvBenchPage />);
    const selector = screen.getByRole("combobox", { name: "添加算子类型" });
    fireEvent.change(formControl(selector), { target: { value: "grayscale" } });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(screen.getByRole("group", { name: "算子 灰度" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "启用 灰度" })).toBeChecked();
  });

  it("keeps keyboard focus on the moved operation when its move button becomes disabled", async () => {
    render(<CvBenchPage />);
    fireEvent.change(formControl(screen.getByRole("combobox", { name: "添加算子类型" })), {
      target: { value: "grayscale" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    const moveUp = screen.getByRole("button", { name: "上移 灰度" });
    moveUp.focus();
    fireEvent.click(moveUp);
    expect(moveUp).toBeDisabled();
    const moveDown = screen.getByRole("button", { name: "下移 灰度" });
    await waitFor(() => expect(moveDown).toHaveFocus());
    fireEvent.click(moveDown);
    expect(moveDown).toBeDisabled();
    await waitFor(() => expect(moveUp).toHaveFocus());
  });

  it("does not restore a moved operation's focus after the user has focused another control", async () => {
    render(<CvBenchPage />);
    const selector = screen.getByRole("combobox", { name: "添加算子类型" });
    fireEvent.change(formControl(selector), { target: { value: "grayscale" } });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    const moveUp = screen.getByRole("button", { name: "上移 灰度" });
    moveUp.focus();
    fireEvent.click(moveUp);
    selector.focus();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(selector).toHaveFocus();
  });

  it("keeps files lazy, decodes only the selected item and exports its full result", async () => {
    render(<CvBenchPage />);
    fireEvent.click(screen.getByText("加载测试图片"));
    await waitFor(() => expect(screen.getByTestId("preview")).toHaveTextContent("10"));
    expect(screen.getByRole("button", { name: "上一张图片" })).toHaveClass("h-9", "w-9");
    expect(screen.getByRole("button", { name: "下一张图片" })).toHaveClass("h-9", "w-9");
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

  it("AC-05 exports all 3 images with matching filenames and pixel content", async () => {
    render(<CvBenchPage />);
    fireEvent.click(screen.getByRole("button", { name: "加载三张测试图片" }));
    expect(screen.getByText("3 张")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("preview")).toHaveTextContent("10"));
    expect(mocks.readA).toHaveBeenCalledOnce();
    expect(mocks.readB).not.toHaveBeenCalled();
    expect(mocks.readC).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "导出全部结果" }));
    await waitFor(() => expect(screen.getByText("已提交浏览器下载 3/3 张")).toBeInTheDocument());

    expect(mocks.download).toHaveBeenCalledTimes(3);
    expect(mocks.download.mock.calls).toEqual([
      [new Uint8Array([10]), "image/png", "result_first.png"],
      [new Uint8Array([200]), "image/png", "result_second.png"],
      [new Uint8Array([120]), "image/png", "result_third.png"],
    ]);
    // first.png is read twice: once for the selected preview, once for the batch;
    // the other two images are decoded only when the batch reaches them.
    expect(mocks.readA).toHaveBeenCalledTimes(2);
    expect(mocks.readB).toHaveBeenCalledOnce();
    expect(mocks.readC).toHaveBeenCalledOnce();
    expect(mocks.process).toHaveBeenCalledTimes(3);
    expect(mocks.encode).toHaveBeenCalledTimes(3);
    expect(screen.getByText("已提交浏览器下载 3/3 张")).toHaveAttribute("role", "status");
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
    expect(screen.getByRole("group", { name: "算子管线" })).toHaveAttribute("inert");
    expect(screen.getByRole("group", { name: "算子管线" })).toHaveAttribute("aria-busy", "true");
    fireEvent.click(screen.getByRole("button", { name: "取消处理" }));
    await waitFor(() => expect(screen.getByText("已取消批量导出，已完成的文件保留")).toBeInTheDocument());
    expect(mocks.readB).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("lets keyboard users change the operation order and disables moves at the ends", () => {
    render(<CvBenchPage />);
    fireEvent.click(screen.getByRole("button", { name: "距离变换预设" }));

    const moveUpFirst = screen.getByRole("button", { name: "上移 均值模糊" });
    const moveDownLast = screen.getByRole("button", { name: "下移 距离变换" });
    const moveUpSecond = screen.getByRole("button", { name: "上移 HSV inRange" });
    expect(moveUpFirst).toBeDisabled();
    expect(moveUpFirst).toHaveClass("h-8", "w-8");
    expect(moveDownLast).toBeDisabled();
    expect(moveDownLast).toHaveClass("h-8", "w-8");
    expect(moveUpSecond).toBeEnabled();
    expect(moveUpSecond).toHaveClass("h-8", "w-8");

    fireEvent.click(screen.getByRole("button", { name: "上移 HSV inRange" }));

    const opGroups = screen
      .getAllByRole("group")
      .filter((element) => element.getAttribute("aria-label")?.startsWith("算子 "));
    expect(opGroups.slice(0, 3).map((element) => element.getAttribute("aria-label"))).toEqual([
      "算子 HSV inRange",
      "算子 均值模糊",
      "算子 形态学开（兼容）",
    ]);
  });
});
