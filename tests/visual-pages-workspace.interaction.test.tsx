import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import HsvThresholdPage from "@/pages/HsvThresholdPage";
import ColorLabPage from "@/pages/ColorLabPage";
import FilterLabPage from "@/pages/FilterLabPage";
import MorphologyPage from "@/pages/MorphologyPage";
import BlobLabPage from "@/pages/BlobLabPage";
import ImageResizePage from "@/pages/ImageResizePage";
import AffineWarpPage from "@/pages/AffineWarpPage";
import EdgeCannyPage from "@/pages/EdgeCannyPage";
import HoughDetectPage from "@/pages/HoughDetectPage";
import ImageDiffPage from "@/pages/ImageDiffPage";
import ThresholdContourPage from "@/pages/ThresholdContourPage";
import { downloadEnvelopeJson } from "@/lib/visual/export-schema";
import { defaultMorphologyParams } from "@/lib/morphology";
import { defaultBlobLabParams } from "@/lib/blob-lab";
import { defaultImageResizeParams } from "@/lib/image-resize";
import { defaultThresholdContourParams } from "@/lib/threshold-contour";
import {
  getVisualWorkbench,
  materializeVisualResource,
  queueVisualTransfer,
  resetVisualWorkspace,
  visualValueSetter,
} from "@/lib/visual/workspace";

// Keep the real async hook and WASM engine; only replace browser Worker transport.
// A small preview makes accidental preview-pixel transfer observable.
vi.mock("@/lib/visual/processing", async () => {
  const { executeVisualPipeline } = await import("@/lib/visual/processing-kernel");
  const processVisualPipeline = (
    source: ImageData,
    pipeline: import("@/lib/cv-bench/ops").CvPipeline,
    options: import("@/lib/visual/processing-types").VisualProcessingOptions = {},
  ) => executeVisualPipeline(source, pipeline, { ...options, previewMaxSide: 32 });
  return {
    processVisualPipeline,
    processVisualImage: async (
      source: ImageData,
      pipeline: import("@/lib/cv-bench/ops").CvPipeline,
      options?: import("@/lib/visual/processing-types").VisualProcessingOptions,
    ) => (await processVisualPipeline(source, pipeline, options)).image,
  };
});
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});

vi.mock("@/components/visual/VisualComparePreview", () => ({
  VisualComparePreview: () => <div data-testid="compare-preview" />,
}));
vi.mock("@/components/visual/VisualCanvasPreview", () => ({
  VisualCanvasPreview: () => <div data-testid="canvas-preview" />,
}));
vi.mock("@/lib/visual/export-schema", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/visual/export-schema")>()),
  downloadEnvelopeJson: vi.fn(),
}));

function mount(page: React.ReactNode) {
  return render(
    <MemoryRouter>
      <TooltipProvider>{page}</TooltipProvider>
    </MemoryRouter>,
  );
}

function saveDraft<T>(tool: string, key: string, value: T) {
  visualValueSetter(tool, key, value)(value);
}

async function readyResult(tool: string) {
  await waitFor(
    () => {
      const resource = getVisualWorkbench(tool)?.resources.find((candidate) => candidate.id === "result");
      expect(resource?.image ?? resource?.preview).toBeInstanceOf(ImageData);
    },
    { timeout: 5000 },
  );
  return getVisualWorkbench(tool)!.resources.find((resource) => resource.id === "result")!;
}

function fixture() {
  const image = new ImageData(2048, 4);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      image.data.set(x >= 40 && x < 80 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * image.width + x) * 4);
    }
  }
  return image;
}

describe("visual page workspace integration", () => {
  beforeEach(() => resetVisualWorkspace());
  afterEach(() => {
    cleanup();
    resetVisualWorkspace();
  });

  it("exposes the filter type as a named single-selection button group", () => {
    mount(<FilterLabPage />);
    const group = screen.getByRole("group", { name: "滤波类型" });
    const gaussian = within(group).getByRole("button", { name: "高斯模糊" });
    const bilateral = within(group).getByRole("button", { name: "双边滤波" });
    expect(gaussian).toHaveAttribute("aria-pressed", "true");
    expect(bilateral).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(bilateral);

    expect(gaussian).toHaveAttribute("aria-pressed", "false");
    expect(bilateral).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("spinbutton", { name: "邻域半径（像素）数值" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "颜色容差数值" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "空间尺度（像素）数值" })).toBeInTheDocument();
    fireEvent.click(within(group).getByRole("button", { name: "反锐化" }));
    const amount = screen.getByRole("spinbutton", { name: "锐化强度数值" });
    fireEvent.change(amount, { target: { value: "2.5" } });
    fireEvent.keyDown(amount, { key: "Enter" });
    expect(getVisualWorkbench("filter-lab")!.params).toMatchObject({ kind: "unsharp", amount: 2.5 });
    expect(screen.getByRole("spinbutton", { name: "核半径（像素）数值" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "差异阈值数值" })).toBeInTheDocument();
  });

  it("exposes color lab modes as named single-selection groups with announced status", async () => {
    saveDraft("color-adjust", "source", new ImageData(new Uint8ClampedArray([40, 80, 120, 255]), 1, 1));
    mount(<ColorLabPage />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("通道预览"));

    const viewGroup = screen.getByRole("group", { name: "视图模式" });
    expect(within(viewGroup).getByRole("button", { name: "通道拆分" })).toHaveAttribute("aria-pressed", "true");
    expect(within(viewGroup).getByRole("button", { name: "光照增强" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(within(viewGroup).getByRole("button", { name: "光照增强" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("增强对比"));
    const enhanceGroup = screen.getByRole("group", { name: "增强方式" });
    expect(within(enhanceGroup).getByRole("button", { name: "CLAHE" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(enhanceGroup).getByRole("button", { name: "亮度/对比度" }));
    expect(within(enhanceGroup).getByRole("button", { name: "亮度/对比度" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("spinbutton", { name: "亮度数值" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "对比度数值" })).toBeInTheDocument();

    fireEvent.click(within(viewGroup).getByRole("button", { name: "通道拆分" }));
    const colorSpaceGroup = screen.getByRole("group", { name: "色彩空间" });
    expect(within(colorSpaceGroup).getByRole("button", { name: "RGB" })).toHaveAttribute("aria-pressed", "true");
  });

  it("supports HSV eyedropper sampling by keyboard coordinates and announces the result", async () => {
    const image = new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]), 2, 1);
    saveDraft("hsv-threshold", "source", image);
    saveDraft("hsv-threshold", "fileLabel", "pixels.png");
    mount(<HsvThresholdPage />);
    await readyResult("hsv-threshold");

    const toggle = screen.getByRole("button", { name: "取色" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);

    expect(screen.getByRole("button", { name: "退出取色" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("spinbutton", { name: "取色 X 坐标" })).toHaveAttribute("max", "1");
    expect(screen.getByRole("spinbutton", { name: "取色 Y 坐标" })).toHaveAttribute("max", "0");
    fireEvent.change(screen.getByRole("spinbutton", { name: "取色 X 坐标" }), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "按坐标取色" }));

    expect(screen.getByText("已取色 HSV(60, 255, 255)")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已取色 HSV(60, 255, 255)");
    fireEvent.click(screen.getByRole("button", { name: "清除" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "取色像素坐标" })).not.toBeInTheDocument();
    expect(screen.queryByText(/已取色 HSV/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出掩码" })).toBeDisabled();
  });

  it("moves an original-resolution HSV mask through morphology into Blob without re-thresholding", async () => {
    const image = fixture();
    saveDraft("hsv-threshold", "source", image);
    saveDraft("hsv-threshold", "fileLabel", "source.png");
    saveDraft("hsv-threshold", "range", { hmin: 0, hmax: 10, smin: 200, smax: 255, vmin: 100, vmax: 255 });
    // A threshold of 255 would erase all white foreground if either receiver thresholded again.
    saveDraft("morphology", "params", {
      ...defaultMorphologyParams(),
      kernelSize: 1,
      binary: true,
      binaryThreshold: 255,
    });
    saveDraft("blob-lab", "params", { ...defaultBlobLabParams(), mode: "global", thresh: 255, minArea: 0 });

    const hsv = mount(<HsvThresholdPage />);
    const hsvResource = await readyResult("hsv-threshold");
    expect(hsvResource.preview!.width).toBe(32);
    let mask!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      mask = await materializeVisualResource("hsv-threshold", "result", new AbortController().signal);
    });
    expect(mask.kind).toBe("binary-mask");
    expect(mask.image.width).toBe(2048);
    expect(mask.image.data[40 * 4]).toBe(255);
    expect(image.data[0]).toBe(0);
    expect(image.data[2]).toBe(255);
    hsv.unmount();

    act(() => {
      queueVisualTransfer(mask, "morphology", "source");
    });
    const morph = mount(<MorphologyPage />);
    await waitFor(() => expect(getVisualWorkbench("morphology")!.resources[0].image).toBe(mask.image));
    const binary = screen.getByRole("button", { name: "二值化输入" });
    expect(binary).toHaveTextContent("输入为掩码");
    expect(binary).toBeDisabled();
    expect(binary).toHaveAttribute("aria-pressed", "true");
    await readyResult("morphology");
    let cleaned!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      cleaned = await materializeVisualResource("morphology", "result", new AbortController().signal);
    });
    expect(cleaned.kind).toBe("binary-mask");
    expect(cleaned.image.data).toEqual(mask.image.data);
    expect(cleaned.parentIds).toContain(mask.id);
    morph.unmount();

    act(() => {
      queueVisualTransfer(cleaned, "blob-lab", "source");
    });
    const blob = mount(<BlobLabPage />);
    await waitFor(() => expect(getVisualWorkbench("blob-lab")!.resources[0].image).toBe(cleaned.image));
    await readyResult("blob-lab");
    expect(getVisualWorkbench("blob-lab")!.resources.find((resource) => resource.id === "result")!.image!.data).toEqual(
      cleaned.image.data,
    );
    expect(screen.getByText("160")).toBeInTheDocument();
    const blobRegion = screen.getByRole("region", { name: "Blob 检测结果列表，最多显示前 50 项，可滚动查看" });
    expect(blobRegion).toHaveAttribute("tabindex", "0");
    expect(blobRegion).toHaveClass("max-h-[min(56dvh,38rem)]", "focus-windows");
    const blobTable = within(blobRegion).getByRole("table", { name: "Blob 检测结果" });
    expect(within(blobTable).getAllByRole("columnheader")).toHaveLength(6);
    expect(
      within(blobTable)
        .getAllByRole("columnheader")
        .every((cell) => cell.getAttribute("scope") === "col"),
    ).toBe(true);
    expect(within(blobTable).getAllByRole("rowheader")).toHaveLength(1);
    expect(formControl(screen.getByRole("combobox"))).toBeDisabled();
    const blobInvert = screen.getByRole("button", { name: "反色" });
    expect(blobInvert).toBeDisabled();
    expect(blobInvert).toHaveTextContent("沿用掩码");
    expect(blobInvert).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "仅掩码" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "最小面积数值" }), { target: { value: "120" } });
    fireEvent.blur(screen.getByRole("spinbutton", { name: "最小面积数值" }));
    blob.unmount();

    mount(<BlobLabPage />);
    expect(screen.getByRole("button", { name: "仅掩码" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "彩色叠加" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("slider", { name: "最小面积" })).toHaveAttribute("aria-valuenow", "120");
    expect(getVisualWorkbench("blob-lab")!.resources[0].image).toBe(cleaned.image);
    expect(screen.getByText("160")).toBeInTheDocument();
  });

  it("resizes the original dimensions and sends full pixels instead of its small display preview", async () => {
    const image = fixture();
    saveDraft("image-resize", "source", image);
    saveDraft("image-resize", "params", { ...defaultImageResizeParams(), mode: "scale", scale: 0.5 });
    mount(<ImageResizePage />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("输出 1024×2 像素 · 双线性"));
    const result = await readyResult("image-resize");
    expect(result.preview!.width).toBe(32);
    let resized!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      resized = await materializeVisualResource("image-resize", "result", new AbortController().signal);
    });
    expect(resized.image.width).toBe(1024);
    expect(resized.image.height).toBe(2);
    expect(resized.image).not.toBe(result.preview);
    expect(image.width).toBe(2048);
    expect(image.height).toBe(4);
  });

  it("uses clear units and plain-language controls for image resizing", () => {
    mount(<ImageResizePage />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.getByRole("slider", { name: "宽度（像素）" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "高度（像素）数值" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "宽度（像素）数值" })).toHaveAttribute("max", "8192");
    expect(screen.getByRole("spinbutton", { name: "高度（像素）数值" })).toHaveAttribute("max", "8192");
    expect(screen.getByRole("checkbox", { name: /保持原图比例（空白处补黑边）/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "插值方式说明" })).toBeInTheDocument();

    fireEvent.change(formControl(screen.getByRole("combobox", { name: "模式" })), {
      target: { value: "scale" },
    });
    expect(screen.getByRole("slider", { name: "缩放比例" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "缩放比例数值" })).toBeInTheDocument();
  });

  it("commits resize widths above 2048 and uses the declared processing limit", async () => {
    saveDraft("image-resize", "source", new ImageData(8, 4));
    saveDraft("image-resize", "params", { ...defaultImageResizeParams(), width: 8, height: 4, keepAspect: false });
    mount(<ImageResizePage />);
    await readyResult("image-resize");
    const width = screen.getByRole("spinbutton", { name: "宽度（像素）数值" });
    width.focus();
    fireEvent.change(width, { target: { value: "4096" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(width).toHaveValue(4096);
    expect(width).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("输出 4096×4 像素"));
    let resized!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      resized = await materializeVisualResource("image-resize", "result", new AbortController().signal);
    });
    expect([resized.image.width, resized.image.height]).toEqual([4096, 4]);
    fireEvent.change(width, { target: { value: "9000" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(width).toHaveValue(8192);
    expect(width).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("输出 8192×4 像素"));
    await act(async () => {
      resized = await materializeVisualResource("image-resize", "result", new AbortController().signal);
    });
    expect([resized.image.width, resized.image.height]).toEqual([8192, 4]);
  });

  it("exposes affine flip and output sizing modes and announces preview status", async () => {
    saveDraft("affine-warp", "source", new ImageData(8, 6));
    saveDraft("affine-warp", "fileLabel", "source.png");
    mount(<AffineWarpPage />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("已变换"));

    const flipGroup = screen.getByRole("group", { name: "翻转" });
    const flipHorizontal = within(flipGroup).getByRole("button", { name: "水平翻转" });
    expect(flipHorizontal).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(flipHorizontal);
    expect(flipHorizontal).toHaveAttribute("aria-pressed", "true");

    const outputGroup = screen.getByRole("group", { name: "输出尺寸模式" });
    const fit = within(outputGroup).getByRole("button", { name: "适应 (fit)" });
    const fixed = within(outputGroup).getByRole("button", { name: "固定" });
    expect(fit).toHaveAttribute("aria-pressed", "true");
    expect(fixed).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(fixed);
    expect(fit).toHaveAttribute("aria-pressed", "false");
    expect(fixed).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("spinbutton", { name: "宽度数值" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "宽度数值" })).toHaveAttribute("min", "1");
    expect(screen.getByRole("spinbutton", { name: "宽度数值" })).toHaveAttribute("max", "8192");
    expect(screen.getByRole("spinbutton", { name: "高度数值" })).toHaveAttribute("min", "1");
    expect(screen.getByRole("spinbutton", { name: "高度数值" })).toHaveAttribute("max", "8192");
  });

  it("preserves valid small affine canvases and fixed widths above 4096", async () => {
    saveDraft("affine-warp", "source", new ImageData(8, 6));
    mount(<AffineWarpPage />);
    fireEvent.click(screen.getByRole("button", { name: "固定" }));
    const height = screen.getByRole("spinbutton", { name: "高度数值" });
    height.focus();
    fireEvent.change(height, { target: { value: "32" } });
    fireEvent.keyDown(height, { key: "Enter" });
    expect(height).toHaveValue(32);
    expect(height).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("8×32"));
    const width = screen.getByRole("spinbutton", { name: "宽度数值" });
    fireEvent.change(width, { target: { value: "4097" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(width).toHaveValue(4097);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("4097×32"));
    const result = getVisualWorkbench("affine-warp")!.resources.find((resource) => resource.id === "result")!.image!;
    expect([result.width, result.height]).toEqual([4097, 32]);
  });

  it("exposes Canny gradient and Sobel modes and announces preview status", async () => {
    saveDraft("edge-canny", "source", new ImageData(8, 6));
    saveDraft("edge-canny", "fileLabel", "source.png");
    mount(<EdgeCannyPage />);
    await readyResult("edge-canny");

    const gradientGroup = screen.getByRole("group", { name: "梯度范数" });
    const l2 = within(gradientGroup).getByRole("button", { name: "L2 梯度" });
    expect(l2).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(l2);
    expect(l2).toHaveAttribute("aria-pressed", "true");

    const sobelGroup = screen.getByRole("group", { name: "Sobel 预览" });
    const sobel = within(sobelGroup).getByRole("button", { name: "Sobel 梯度预览" });
    expect(sobel).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(sobel);
    expect(sobel).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sobel 梯度幅值对比"));
  });

  it("exposes Hough detection and preview modes", () => {
    mount(<HoughDetectPage />);

    const modeGroup = screen.getByRole("group", { name: "霍夫检测模式" });
    const lines = within(modeGroup).getByRole("button", { name: "直线" });
    const circles = within(modeGroup).getByRole("button", { name: "圆" });
    expect(lines).toHaveAttribute("aria-pressed", "true");
    expect(circles).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(circles);
    expect(lines).toHaveAttribute("aria-pressed", "false");
    expect(circles).toHaveAttribute("aria-pressed", "true");

    const displayGroup = screen.getByRole("group", { name: "结果显示" });
    const overlay = within(displayGroup).getByRole("button", { name: "显示叠加检测结果" });
    expect(overlay).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(overlay);
    expect(overlay).toHaveAttribute("aria-pressed", "false");
  });

  it("does not advertise an unavailable result when no image is loaded", () => {
    mount(<HsvThresholdPage />);
    expect(
      getVisualWorkbench("hsv-threshold")!.resources.every(
        (resource) => !resource.image && !resource.preview && !resource.prepare,
      ),
    ).toBe(true);
  });

  it("keeps an incoming threshold mask intact, then invalidates stale pixels when an image requires thresholding", async () => {
    const tool = "threshold-contour";
    const image = new ImageData(
      new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]),
      2,
      2,
    );
    saveDraft(tool, "source", image);
    saveDraft(tool, "sourceKind", "binary-mask");
    saveDraft(tool, "params", { ...defaultThresholdContourParams(), mode: "global", thresh: 255, minArea: 0 });
    mount(<ThresholdContourPage />);
    expect((await readyResult(tool)).image!.data).toEqual(image.data);
    let mask!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      mask = await materializeVisualResource(tool, "result", new AbortController().signal);
    });
    expect(mask.kind).toBe("binary-mask");

    act(() => {
      getVisualWorkbench(tool)!.inputs[0].receive({ ...mask, kind: "image" });
    });
    expect(getVisualWorkbench(tool)!.resources.find((resource) => resource.id === "result")!.image).toBeNull();
    const thresholded = (await readyResult(tool)).image!;
    expect(Array.from(thresholded.data)).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
    expect(Array.from(image.data)).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  });

  it("labels threshold controls and explains the ranked contour table limit", async () => {
    const tool = "threshold-contour";
    const width = 19;
    const data = new Uint8ClampedArray(width * width * 4);
    for (let offset = 3; offset < data.length; offset += 4) data[offset] = 255;
    for (let y = 1; y <= 13; y += 3) {
      for (let x = 1; x <= 13; x += 3) {
        const offset = (y * width + x) * 4;
        data.set([255, 255, 255, 255], offset);
      }
    }
    // The last discovered component is largest, so its source id differs from its display rank.
    data.set([255, 255, 255, 255], (13 * width + 14) * 4);
    saveDraft(tool, "source", new ImageData(data, width, width));
    saveDraft(tool, "sourceKind", "binary-mask");
    saveDraft(tool, "params", { ...defaultThresholdContourParams(), minArea: 0, maxArea: 0 });
    mount(<ThresholdContourPage />);

    await readyResult(tool);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/25 个区域/));
    expect(screen.getByRole("slider", { name: "最小面积" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "最大面积上限数值" })).toBeInTheDocument();
    expect(screen.getByText(/显示前 20 项，共 25 项；导出 JSON 包含全部结果/)).toBeInTheDocument();

    const table = screen.getByRole("table", { name: "按面积从大到小排列的轮廓结果" });
    const region = screen.getByRole("region", { name: "轮廓面积排序结果，可横向滚动" });
    expect(table.parentElement).toBe(region);
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("focus-windows", "overflow-x-auto");
    expect(table.closest(".fluent-card")?.parentElement).toHaveClass("visual-result-stack");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(4);
    expect(headers.every((header) => header.tagName === "TH")).toBe(true);
    expect(headers.map((header) => header.getAttribute("scope"))).toEqual(Array(4).fill("col"));
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(20);
    expect(within(rows[0]!).getByRole("rowheader")).toHaveTextContent("1");
    expect(
      within(rows[0]!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["2", "13.5, 13.0", "13,13 2×1"]);
    expect(within(rows[19]!).getByRole("rowheader")).toHaveTextContent("20");
    const invert = screen.getByRole("button", { name: "反色" });
    expect(invert).toBeDisabled();
    expect(invert).toHaveTextContent("沿用掩码");
    expect(invert).toHaveAttribute("aria-pressed", "false");
    const layers = screen.getByRole("group", { name: "结果层" });
    const contours = within(layers).getByRole("button", { name: "轮廓叠加" });
    const mask = within(layers).getByRole("button", { name: "仅掩码" });
    expect(contours).toHaveAttribute("aria-pressed", "true");
    expect(mask).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(mask);
    expect(contours).toHaveAttribute("aria-pressed", "false");
    expect(mask).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("掩码");
    fireEvent.click(screen.getByRole("button", { name: "清除" }));
    await waitFor(() => expect(screen.getByRole("status")).toBeEmptyDOMElement());
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出轮廓 JSON" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出掩码" })).toBeDisabled();
    expect(getVisualWorkbench(tool)!.resources.find((resource) => resource.id === "result")!.image).toBeNull();
  });

  it("exposes threshold inversion and returns to the original selected state", async () => {
    saveDraft("threshold-contour", "source", new ImageData(2, 2));
    mount(<ThresholdContourPage />);
    await readyResult("threshold-contour");
    const invert = screen.getByRole("button", { name: "反色" });
    expect(invert).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(invert);
    expect(invert).toHaveAttribute("aria-pressed", "true");
    expect(invert).toHaveTextContent("已反色");
    fireEvent.click(invert);
    expect(invert).toHaveAttribute("aria-pressed", "false");
    expect(invert).toHaveTextContent("正常");
  });

  it("requires an explicit resize decision before unequal-sized images can be compared or exported", () => {
    const a = new ImageData(8, 4);
    const b = new ImageData(4, 2);
    saveDraft("image-diff", "imageA", a);
    saveDraft("image-diff", "imageB", b);
    mount(<ImageDiffPage />);
    expect(formControl(screen.getByRole("combobox", { name: "尺寸策略" }))).toHaveValue("strict");
    expect(screen.getByText(/尺寸不一致：A 8×4，B 4×2/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出 JSON" })).toBeDisabled();
    expect(getVisualWorkbench("image-diff")!.resources.find((resource) => resource.id === "result")!.image).toBeNull();

    fireEvent.change(formControl(screen.getByRole("combobox", { name: "尺寸策略" })), {
      target: { value: "resize-b" },
    });
    const workbench = getVisualWorkbench("image-diff")!;
    expect(workbench.params).toMatchObject({ sizePolicy: "resize-b" });
    const output = workbench.resources.find((resource) => resource.id === "result")!.image!;
    expect([output.width, output.height]).toEqual([8, 4]);
    expect(workbench.resources.find((resource) => resource.id === "b")!.image).toBe(b);
    expect([b.width, b.height]).toEqual([4, 2]);
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "导出 JSON" }));
    expect(vi.mocked(downloadEnvelopeJson)).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ sizePolicy: "resize-b" }) }),
    );

    fireEvent.change(formControl(screen.getByRole("combobox", { name: "尺寸策略" })), { target: { value: "strict" } });
    expect(getVisualWorkbench("image-diff")!.resources.find((resource) => resource.id === "result")!.image).toBeNull();
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeDisabled();
  });
});
