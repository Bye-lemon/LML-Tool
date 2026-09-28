import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import HsvThresholdPage from "@/pages/HsvThresholdPage";
import MorphologyPage from "@/pages/MorphologyPage";
import BlobLabPage from "@/pages/BlobLabPage";
import ImageResizePage from "@/pages/ImageResizePage";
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
    expect(screen.getByRole("button", { name: "输入为掩码" })).toBeDisabled();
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
    expect(formControl(screen.getByRole("combobox"))).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "彩色叠加" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "minArea数值" }), { target: { value: "120" } });
    fireEvent.blur(screen.getByRole("spinbutton", { name: "minArea数值" }));
    blob.unmount();

    mount(<BlobLabPage />);
    expect(screen.getByRole("button", { name: "仅掩码" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "minArea" })).toHaveAttribute("aria-valuenow", "120");
    expect(getVisualWorkbench("blob-lab")!.resources[0].image).toBe(cleaned.image);
    expect(screen.getByText("160")).toBeInTheDocument();
  });

  it("resizes the original dimensions and sends full pixels instead of its small display preview", async () => {
    const image = fixture();
    saveDraft("image-resize", "source", image);
    saveDraft("image-resize", "params", { ...defaultImageResizeParams(), mode: "scale", scale: 0.5 });
    mount(<ImageResizePage />);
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
