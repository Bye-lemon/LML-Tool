import { describe, expect, it } from "vitest";
import { buildCannyOpenCvScript } from "../src/lib/edge-canny";
import { buildInRangeOpenCvScript } from "../src/lib/hsv-threshold";
import { buildThresholdContourOpenCvScript } from "../src/lib/threshold-contour";
import { buildPerspectiveWarpOpenCvScript } from "../src/lib/perspective-warp";
import { buildColorLabOpenCvScript, defaultColorLabParams } from "../src/lib/color-lab";
import { buildTemplateMatchOpenCvScript } from "../src/lib/template-match";
import { buildImageDiffOpenCvScript, defaultImageDiffParams } from "../src/lib/image-diff";
import { buildImageHistOpenCvScript } from "../src/lib/image-hist";
import { buildLookScannedOpenCvScript, defaultScanParams } from "../src/lib/look-scanned";
import { buildCvBenchOpenCvScript, createDefaultPipeline } from "../src/lib/cv-bench";

describe("opencv script export", () => {
  it("canny script embeds thresholds", () => {
    const py = buildCannyOpenCvScript({ blurRadius: 2, t1: 40, t2: 120, l2gradient: true });
    expect(py).toContain("import cv2");
    expect(py).toContain("cv2.Canny");
    expect(py).toContain("threshold1=40");
    expect(py).toContain("threshold2=120");
    expect(py).toContain("L2gradient=True");
  });

  it("inRange script uses color space conversion", () => {
    const py = buildInRangeOpenCvScript("hsv", {
      c0min: 10,
      c0max: 80,
      c1min: 40,
      c1max: 255,
      c2min: 40,
      c2max: 255,
    });
    expect(py).toContain("COLOR_BGR2HSV");
    expect(py).toContain("cv2.inRange");
    expect(py).toContain("[10, 40, 40]");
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

  it("color-lab clahe and hist scripts are valid", () => {
    const base = defaultColorLabParams();
    const clahe = buildColorLabOpenCvScript({ ...base, viewMode: "enhance", enhance: "clahe" });
    expect(clahe).toContain("createCLAHE");
    const stretch = buildColorLabOpenCvScript({ ...base, viewMode: "enhance", enhance: "histStretch" });
    expect(stretch).toContain("percentile");
  });

  it("other tool scripts contain cv2 entrypoints", () => {
    expect(buildTemplateMatchOpenCvScript("ccoeff_normed", true)).toContain("matchTemplate");
    expect(buildImageDiffOpenCvScript(defaultImageDiffParams())).toContain("absdiff");
    expect(buildImageHistOpenCvScript()).toContain("calcHist");
    expect(buildLookScannedOpenCvScript(defaultScanParams())).toContain("Approximate reproduction");
    expect(buildCvBenchOpenCvScript(createDefaultPipeline())).toContain("import cv2");
  });
});
