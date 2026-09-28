import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import ImageResizePage from "@/pages/ImageResizePage";
import ImageReshapePage from "@/pages/ImageReshapePage";
import AffineWarpPage from "@/pages/AffineWarpPage";
import PerspectiveWarpPage from "@/pages/PerspectiveWarpPage";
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
      const interpolation = formControl(screen.getByRole("combobox", { name: "插值" }));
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
});
