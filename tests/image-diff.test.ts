import { describe, expect, it } from "vitest";
import {
  absDiff,
  alignImageDiffPair,
  buildImageDiffExportMeta,
  buildImageDiffOpenCvScript,
  computeSsim,
  defaultImageDiffParams,
  maxAbsDiffValue,
  parseImageDiffParamsJson,
} from "../src/lib/image-diff";

function solidImage(w: number, h: number, r: number, g: number, b: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return new ImageData(data, w, h);
}

describe("image-diff", () => {
  it("identical images yield near-zero abs diff and SSIM ~1", () => {
    const a = solidImage(32, 32, 120, 80, 200);
    const b = solidImage(32, 32, 120, 80, 200);
    const diff = absDiff(a, b);
    expect(maxAbsDiffValue(diff)).toBe(0);
    const ssim = computeSsim(a, b);
    expect(ssim.meanSsim).toBeGreaterThan(0.99);
  });

  it("different solid colors yield lower SSIM", () => {
    const a = solidImage(32, 32, 0, 0, 0);
    const b = solidImage(32, 32, 255, 255, 255);
    const ssim = computeSsim(a, b);
    expect(ssim.meanSsim).toBeLessThan(0.5);
    expect(maxAbsDiffValue(absDiff(a, b))).toBeGreaterThan(200);
  });

  it("rejects unequal dimensions unless the caller explicitly requests resize-b", () => {
    const a = solidImage(4, 2, 20, 30, 40);
    const b = solidImage(2, 1, 20, 30, 40);
    expect(() => absDiff(a, b)).toThrow("尺寸不一致");
    expect(() => computeSsim(a, b)).toThrow("尺寸不一致");
    expect(maxAbsDiffValue(absDiff(a, b, "resize-b"))).toBe(0);
    expect(computeSsim(a, b, "resize-b").meanSsim).toBeGreaterThan(0.99);
    expect([b.width, b.height]).toEqual([2, 1]);
  });

  it("uses deterministic nearest-neighbor pixels without changing the original B or its alpha", () => {
    const a = solidImage(4, 1, 0, 0, 0);
    const b = new ImageData(new Uint8ClampedArray([10, 20, 30, 80, 90, 100, 110, 160]), 2, 1);
    const original = new Uint8ClampedArray(b.data);
    const [, aligned] = alignImageDiffPair(a, b, "resize-b");
    expect([...aligned.data]).toEqual([10, 20, 30, 80, 10, 20, 30, 80, 90, 100, 110, 160, 90, 100, 110, 160]);
    expect(b.data).toEqual(original);
    expect(aligned).not.toBe(b);
  });

  it("round-trips the explicit policy in params and export metadata, with strict legacy defaults", () => {
    expect(defaultImageDiffParams().sizePolicy).toBe("strict");
    expect(parseImageDiffParamsJson({ mode: "abs-diff", thresh: 32 })?.sizePolicy).toBe("strict");
    const params = parseImageDiffParamsJson({ mode: "threshold", thresh: 10, sizePolicy: "resize-b" })!;
    expect(buildImageDiffExportMeta(params)).toEqual({ mode: "threshold", thresh: 10, sizePolicy: "resize-b" });
    expect(parseImageDiffParamsJson({ mode: "abs-diff", thresh: 32, sizePolicy: "silent" })).toBeNull();
  });

  it("exports the same dimension gate and nearest-neighbor policy to OpenCV", () => {
    const strict = buildImageDiffOpenCvScript(defaultImageDiffParams());
    const resize = buildImageDiffOpenCvScript({
      ...defaultImageDiffParams(),
      mode: "threshold",
      sizePolicy: "resize-b",
    });
    expect(strict).toContain('SIZE_POLICY = "strict"');
    expect(strict).toContain('if SIZE_POLICY != "resize-b":');
    expect(strict).toContain('raise SystemExit("image sizes differ');
    expect(resize).toContain('SIZE_POLICY = "resize-b"');
    expect(resize).toContain("interpolation=cv2.INTER_NEAREST");
    expect(resize).toContain("magnitude = np.max(diff, axis=2)");
    expect(resize).toContain("magnitude >= 32");
  });
});
