import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import ImageResizePage from "@/pages/ImageResizePage";
import ImageReshapePage from "@/pages/ImageReshapePage";
import AffineWarpPage from "@/pages/AffineWarpPage";
import PerspectiveWarpPage from "@/pages/PerspectiveWarpPage";
import MeasureAnnotatePage from "@/pages/MeasureAnnotatePage";
import { defaultImageResizeParams } from "@/lib/image-resize";
import { defaultImageReshapeParams } from "@/lib/image-reshape";
import { defaultAffineWarpParams } from "@/lib/affine-warp";
import { defaultInsetQuad } from "@/lib/perspective-warp";
import {
  getVisualWorkbench,
  materializeVisualResource,
  resetVisualWorkspace,
  visualValueSetter,
} from "@/lib/visual/workspace";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { downloadEnvelopeJson } from "@/lib/visual/export-schema";

// Keep the real asynchronous preview hook and native engine; replace only Worker transport.
vi.mock("@/lib/visual/processing", async () => {
  const { executeVisualPipeline } = await import("@/lib/visual/processing-kernel");
  return {
    processVisualPipeline: executeVisualPipeline,
    processVisualImage: async (
      source: ImageData,
      pipeline: import("@/lib/cv-bench/ops").CvPipeline,
      options?: import("@/lib/visual/processing-types").VisualProcessingOptions,
    ) => (await executeVisualPipeline(source, pipeline, options)).image,
  };
});
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
vi.mock("@/components/visual/VisualComparePreview", () => ({ VisualComparePreview: () => null }));
vi.mock("@/components/visual/VisualCanvasPreview", () => ({ VisualCanvasPreview: () => null }));
vi.mock("@/lib/visual/export-script", () => ({ exportOpenCvScript: vi.fn() }));
vi.mock("@/lib/visual/export-schema", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/visual/export-schema")>()),
  downloadEnvelopeJson: vi.fn(),
}));

function save<T>(tool: string, key: string, value: T) {
  visualValueSetter(tool, key, value)(value);
}
function fixture() {
  const image = new ImageData(4, 4);
  for (let i = 0; i < 16; i++) {
    const v = i % 3 ? 255 : 0;
    image.data.set([v, v, v, 255], i * 4);
  }
  return image;
}
function mount(page: React.ReactNode) {
  return render(
    <MemoryRouter>
      <TooltipProvider>{page}</TooltipProvider>
    </MemoryRouter>,
  );
}
async function expectBinaryResult(tool: string) {
  await waitFor(
    () => {
      const resource = getVisualWorkbench(tool)?.resources.find((candidate) => candidate.id === "result");
      expect(resource?.image ?? resource?.preview).toBeInstanceOf(ImageData);
    },
    { timeout: 5000 },
  );
  let asset!: Awaited<ReturnType<typeof materializeVisualResource>>;
  await act(async () => {
    asset = await materializeVisualResource(tool, "result", new AbortController().signal);
  });
  expect(asset.kind).toBe("binary-mask");
  for (let i = 0; i < asset.image.data.length; i += 4) {
    const value = asset.image.data[i]!;
    expect([0, 255]).toContain(value);
    expect(Array.from(asset.image.data.slice(i, i + 4))).toEqual([value, value, value, 255]);
  }
  return asset;
}

describe("geometry page mask transfer", () => {
  beforeEach(() => {
    resetVisualWorkspace();
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });
  afterEach(() => {
    cleanup();
    resetVisualWorkspace();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("commits reshape dimensions using the processing limit and preserves full output", async () => {
    const tool = "image-reshape";
    save(tool, "source", fixture());
    save(tool, "params", { ...defaultImageReshapeParams(), width: 4, height: 4 });
    mount(<ImageReshapePage />);
    const width = screen.getByRole("spinbutton", { name: "宽度（像素）数值" });
    expect(width).toHaveAttribute("max", "8192");
    expect(screen.getByRole("spinbutton", { name: "高度（像素）数值" })).toHaveAttribute("max", "8192");
    width.focus();
    fireEvent.change(width, { target: { value: "4096" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(width).toHaveValue(4096);
    expect(width).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("4096×4"));
    let output!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      output = await materializeVisualResource(tool, "result", new AbortController().signal);
    });
    expect([output.image.width, output.image.height]).toEqual([4096, 4]);
    fireEvent.change(width, { target: { value: "9000" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(width).toHaveValue(8192);
    await act(async () => {
      output = await materializeVisualResource(tool, "result", new AbortController().signal);
    });
    expect([output.image.width, output.image.height]).toEqual([8192, 4]);
  });

  it("disables reshape image export when reinterpret dimensions do not preserve pixel count", async () => {
    const tool = "image-reshape";
    save(tool, "source", fixture());
    save(tool, "params", { ...defaultImageReshapeParams(), mode: "reinterpret", width: 5, height: 4 });
    mount(<ImageReshapePage />);
    expect(screen.getByRole("status")).toHaveTextContent("reinterpret 要求宽×高=16（当前 20）");
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeDisabled();
    expect(getVisualWorkbench(tool)!.resources.find((item) => item.id === "result")!.preview).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "建议近方形尺寸" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "导出 PNG" })).toBeEnabled());
    let output!: Awaited<ReturnType<typeof materializeVisualResource>>;
    await act(async () => {
      output = await materializeVisualResource(tool, "result", new AbortController().signal);
    });
    expect([output.image.width, output.image.height]).toEqual([4, 4]);
  });

  it.each([
    [
      "image-resize",
      <ImageResizePage />,
      "params",
      { ...defaultImageResizeParams(), mode: "scale", scale: 1.5, interp: "bilinear" },
    ],
    [
      "affine-warp",
      <AffineWarpPage />,
      "params",
      { ...defaultAffineWarpParams(), rotationDeg: 27, interp: "bilinear" },
    ],
    ["perspective-warp", <PerspectiveWarpPage />, "sampling", { interp: "bilinear" }],
  ] as const)(
    "%s locks nearest for masks, exports it and restores the image draft",
    async (tool, page, draftKey, draft) => {
      save(tool, "source", fixture());
      save(tool, "sourceKind", "binary-mask");
      save(tool, draftKey, draft);
      if (tool === "perspective-warp") {
        save(tool, "points", defaultInsetQuad(4, 4));
        save(tool, "outW", 7);
        save(tool, "outH", 9);
      }
      mount(page);
      const interpolation = formControl(screen.getByRole("combobox", { name: /插值/ }));
      expect(interpolation).toBeDisabled();
      expect(interpolation).toHaveValue("nearest");
      expect(getVisualWorkbench(tool)!.params).toMatchObject({ interp: "nearest" });
      const asset = await expectBinaryResult(tool);
      fireEvent.click(screen.getByRole("button", { name: "导出 OpenCV 脚本" }));
      expect(vi.mocked(exportOpenCvScript).mock.lastCall![1]).toContain("cv2.INTER_NEAREST");
      if (tool !== "affine-warp") {
        fireEvent.click(screen.getByRole("button", { name: "导出 JSON" }));
        expect(vi.mocked(downloadEnvelopeJson)).toHaveBeenLastCalledWith(
          expect.objectContaining({ params: expect.objectContaining({ interp: "nearest" }) }),
        );
      }
      act(() => {
        getVisualWorkbench(tool)!.inputs[0].receive({ ...asset, kind: "image" });
      });
      expect(interpolation).toBeEnabled();
      expect(interpolation).toHaveValue("bilinear");
      expect(getVisualWorkbench(tool)!.params).toMatchObject({ interp: "bilinear" });
      expect(getVisualWorkbench(tool)!.resources.find((resource) => resource.id === "result")!.kind).toBe("image");
    },
  );

  it("locks black canvas fill for masks and restores the user's color fill after receiving an image", async () => {
    const tool = "image-reshape";
    save(tool, "source", fixture());
    save(tool, "sourceKind", "binary-mask");
    save(tool, "params", {
      ...defaultImageReshapeParams(),
      mode: "pad",
      width: 7,
      height: 9,
      fillR: 40,
      fillG: 80,
      fillB: 120,
    });
    mount(<ImageReshapePage />);
    for (const channel of ["R", "G", "B"]) {
      expect(screen.getByRole("slider", { name: `填 ${channel}` })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("slider", { name: `填 ${channel}` })).toHaveAttribute("aria-valuenow", "0");
    }
    const asset = await expectBinaryResult(tool);
    fireEvent.click(screen.getByRole("button", { name: "导出 JSON" }));
    expect(vi.mocked(downloadEnvelopeJson)).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ fillR: 0, fillG: 0, fillB: 0 }) }),
    );
    act(() => {
      getVisualWorkbench(tool)!.inputs[0].receive({ ...asset, kind: "image" });
    });
    expect(screen.getByRole("slider", { name: "填 R" })).not.toHaveAttribute("aria-disabled", "true");
    expect(getVisualWorkbench(tool)!.params).toMatchObject({ fillR: 40, fillG: 80, fillB: 120 });
  });

  it("allows keyboard editing perspective corner coordinates within the source image", () => {
    const tool = "perspective-warp";
    save(tool, "source", fixture());
    save(tool, "sourceKind", "image");
    save(tool, "points", defaultInsetQuad(4, 4));
    mount(<PerspectiveWarpPage />);

    const x = screen.getByRole("spinbutton", { name: "左上角点 X 坐标" });
    x.focus();
    fireEvent.change(x, { target: { value: "99" } });
    fireEvent.keyDown(x, { key: "Enter" });

    expect((getVisualWorkbench(tool)!.params as { points: { x: number }[] }).points[0]).toMatchObject({ x: 4 });
    expect(x).toHaveValue(4);
    expect(x).toHaveFocus();
    expect(screen.getByRole("group", { name: "右下角点坐标" })).toBeInTheDocument();
  });

  it("announces invalid perspective corners and recovers preview export after resetting", () => {
    const tool = "perspective-warp";
    save(tool, "source", fixture());
    save(tool, "sourceKind", "image");
    save(tool, "points", defaultInsetQuad(4, 4));
    save(tool, "outW", 7);
    save(tool, "outH", 9);
    mount(<PerspectiveWarpPage />);

    expect(screen.getByRole("status")).toHaveTextContent("已矫正 · 输出 7×9");
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeEnabled();

    for (const corner of ["左上", "右上", "右下", "左下"]) {
      const y = screen.getByRole("spinbutton", { name: `${corner}角点 Y 坐标` });
      y.focus();
      fireEvent.change(y, { target: { value: "0" } });
      fireEvent.keyDown(y, { key: "Enter" });
      expect(y).toHaveFocus();
    }
    expect(screen.getByRole("status")).toHaveTextContent("四边形面积过小");
    expect(screen.getByRole("status")).toHaveAttribute("aria-atomic", "true");
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeDisabled();
    expect(getVisualWorkbench(tool)!.resources.find((resource) => resource.id === "result")!.image).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重置角点" }));
    expect(screen.getByRole("status")).toHaveTextContent("已矫正");
    expect(screen.getByRole("button", { name: "导出 PNG" })).toBeEnabled();
    expect(getVisualWorkbench(tool)!.resources.find((resource) => resource.id === "result")!.image).toBeInstanceOf(
      ImageData,
    );
  });

  it("allows keyboard entry of measurement points in source-image coordinates", async () => {
    const tool = "measure-annotate";
    save(tool, "source", fixture());
    save(tool, "sourceKind", "image");
    mount(<MeasureAnnotatePage />);

    const x = screen.getByRole("spinbutton", { name: "X" });
    const y = screen.getByRole("spinbutton", { name: "Y" });
    fireEvent.change(x, { target: { value: "0" } });
    fireEvent.change(y, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "添加点" }));

    fireEvent.change(x, { target: { value: "3" } });
    fireEvent.change(y, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "添加点" }));

    const params = getVisualWorkbench(tool)!.params as {
      annotations: { kind: string; points: { x: number; y: number }[] }[];
    };
    expect(params.annotations).toHaveLength(1);
    expect(params.annotations[0]).toMatchObject({
      kind: "distance",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
    });
    expect(screen.getByRole("status")).toHaveTextContent("已选 0/2");
  });
});
