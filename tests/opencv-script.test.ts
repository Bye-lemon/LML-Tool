import { describe, expect, it } from "vitest";
import { buildAffineWarpOpenCvScript, defaultAffineWarpParams } from "../src/lib/affine-warp";
import { buildBlobLabOpenCvScript, defaultBlobLabParams } from "../src/lib/blob-lab";
import { buildCannyOpenCvScript } from "../src/lib/edge-canny";
import { buildColorLabOpenCvScript, defaultColorLabParams } from "../src/lib/color-lab";
import { buildCvBenchOpenCvScript, createDefaultPipeline } from "../src/lib/cv-bench";
import { buildFilterLabOpenCvScript, defaultFilterLabParams } from "../src/lib/filter-lab";
import { buildHoughDetectOpenCvScript, defaultHoughParams } from "../src/lib/hough-detect";
import { buildHsvThresholdOpenCvScript } from "../src/lib/hsv-threshold";
import { buildImageDiffOpenCvScript, defaultImageDiffParams } from "../src/lib/image-diff";
import { buildImageHistOpenCvScript } from "../src/lib/image-hist";
import { buildImageReshapeOpenCvScript, defaultImageReshapeParams } from "../src/lib/image-reshape";
import { buildImageResizeOpenCvScript, defaultImageResizeParams } from "../src/lib/image-resize";
import { buildLookScannedOpenCvScript, defaultScanParams } from "../src/lib/look-scanned";
import { buildMorphologyOpenCvScript, defaultMorphologyParams } from "../src/lib/morphology";
import { buildPerspectiveWarpOpenCvScript } from "../src/lib/perspective-warp";
import { buildTemplateMatchOpenCvScript } from "../src/lib/template-match";
import { buildThresholdContourOpenCvScript } from "../src/lib/threshold-contour";

describe("opencv script export", () => {
  it("canny script embeds thresholds", () => {
    const py = buildCannyOpenCvScript({ blurRadius: 2, t1: 40, t2: 120, l2gradient: true });
    expect(py).toContain("import cv2");
    expect(py).toContain("cv2.Canny");
    expect(py).toContain("threshold1=40");
    expect(py).toContain("threshold2=120");
    expect(py).toContain("L2gradient=True");
  });

  it("hsv script uses HsvRange fields", () => {
    const py = buildHsvThresholdOpenCvScript({
      hmin: 10,
      hmax: 80,
      smin: 40,
      smax: 255,
      vmin: 40,
      vmax: 255,
    });
    expect(py).toContain("COLOR_BGR2HSV");
    expect(py).toContain("cv2.inRange");
    expect(py).toContain("[10, 40, 40]");
    expect(py).toContain("[80, 255, 255]");
  });

  it("threshold contour script includes findContours", () => {
    const py = buildThresholdContourOpenCvScript({
      mode: "adaptive-gaussian",
      thresh: 127,
      blockSize: 11,
      C: 2,
      invert: false,
      morph: "open",
      morphKernel: 3,
      morphIterations: 1,
      minArea: 16,
      maxArea: 0,
    });
    expect(py).toContain("adaptiveThreshold");
    expect(py).toContain("MORPH_OPEN");
    expect(py).toContain("findContours");
  });

  it("perspective script embeds corner points", () => {
    const py = buildPerspectiveWarpOpenCvScript(
      [
        { x: 10, y: 20 },
        { x: 200, y: 20 },
        { x: 200, y: 300 },
        { x: 10, y: 300 },
      ],
      400,
      500,
    );
    expect(py).toContain("getPerspectiveTransform");
    expect(py).toContain("warpPerspective");
    expect(py).toContain("(400, 500)");
  });

  it("color-lab clahe/gamma/brightness scripts are valid", () => {
    const base = defaultColorLabParams();
    expect(buildColorLabOpenCvScript({ ...base, viewMode: "enhance", enhance: "clahe" })).toContain("createCLAHE");
    expect(buildColorLabOpenCvScript({ ...base, viewMode: "enhance", enhance: "gamma" })).toContain("LUT");
    expect(buildColorLabOpenCvScript({ ...base, viewMode: "enhance", enhance: "brightness" })).toContain(
      "np.clip(np.floor(adjusted + 0.5)",
    );
  });

  it("morphology / filter / affine use page field names", () => {
    const morph = buildMorphologyOpenCvScript(defaultMorphologyParams());
    expect(morph).toContain("getStructuringElement");
    expect(morph).toContain("MORPH_OPEN");

    const filter = buildFilterLabOpenCvScript({ ...defaultFilterLabParams(), kind: "bilateral" });
    expect(filter).toContain("bilateralFilter");

    const affine = buildAffineWarpOpenCvScript(defaultAffineWarpParams());
    expect(affine).toContain("co * sx, (co * shear - si) * sy");
    expect(affine).toContain("warpAffine");
  });

  it("resize / reshape / blob / hough scripts contain entrypoints", () => {
    expect(buildImageResizeOpenCvScript(defaultImageResizeParams())).toContain("cv2.resize");
    expect(buildImageReshapeOpenCvScript(defaultImageReshapeParams())).toContain("wrote reshape");
    expect(buildBlobLabOpenCvScript(defaultBlobLabParams())).toContain("connectedComponentsWithStats");
    expect(buildHoughDetectOpenCvScript(defaultHoughParams())).toContain("HoughLinesP");
    expect(buildHoughDetectOpenCvScript({ ...defaultHoughParams(), mode: "circles" })).toContain("HoughCircles");
  });

  it("other tool scripts contain cv2 entrypoints", () => {
    expect(buildTemplateMatchOpenCvScript("ccoeff_normed", true)).toContain("matchTemplate");
    expect(buildImageDiffOpenCvScript(defaultImageDiffParams())).toContain("absdiff");
    expect(buildImageHistOpenCvScript()).toContain("calcHist");
    expect(buildLookScannedOpenCvScript(defaultScanParams())).toContain("Approximate reproduction");
    const bench = buildCvBenchOpenCvScript(createDefaultPipeline());
    expect(bench).toContain("import cv2");
    expect(bench).not.toContain("# unsupported op");
  });
});
