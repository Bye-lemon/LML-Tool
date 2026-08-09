import { describe, expect, it } from "vitest";
import {
  buildHoughExport,
  defaultHoughParams,
  overlayHoughResult,
  parseHoughParamsJson,
  runHough,
  validateHoughParams,
} from "../src/lib/hough-detect";

function solidImage(w: number, h: number, v: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  return new ImageData(data, w, h);
}

/** Vertical white strip on black — strong vertical edges. */
function verticalLineImage(w: number, h: number, x: number): ImageData {
  const img = solidImage(w, h, 0);
  for (let y = 0; y < h; y++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx;
      if (xx < 0 || xx >= w) continue;
      const i = (y * w + xx) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
    }
  }
  return img;
}

/** Filled white circle on black. */
function filledCircleImage(w: number, h: number, cx: number, cy: number, r: number): ImageData {
  const img = solidImage(w, h, 0);
  const r2 = r * r;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) {
        const i = (y * w + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
      }
    }
  }
  return img;
}

describe("hough-detect params", () => {
  it("validates defaults", () => {
    expect(validateHoughParams(defaultHoughParams())).toBeNull();
  });

  it("parses params JSON", () => {
    const parsed = parseHoughParamsJson({
      mode: "circles",
      blurRadius: 1,
      t1: 40,
      t2: 120,
      rho: 1,
      theta: 1,
      threshold: 50,
      maxLines: 10,
      dp: 1,
      minDist: 15,
      param1: 80,
      param2: 25,
      minRadius: 10,
      maxRadius: 40,
      maxCircles: 5,
      maxSide: 256,
    });
    expect(parsed?.mode).toBe("circles");
    expect(parsed?.param2).toBe(25);
  });

  it("rejects invalid t1 > t2", () => {
    const p = defaultHoughParams();
    p.t1 = 200;
    p.t2 = 50;
    expect(validateHoughParams(p)).toMatch(/t1/);
  });
});

describe("hough-detect lines", () => {
  it("detects a vertical line on a synthetic image", () => {
    const img = verticalLineImage(96, 96, 48);
    const result = runHough(img, {
      ...defaultHoughParams(),
      mode: "lines",
      blurRadius: 0,
      t1: 20,
      t2: 60,
      rho: 1,
      theta: 1,
      threshold: 40,
      maxLines: 8,
      maxSide: 512,
    });
    expect(result.lines.length).toBeGreaterThan(0);
    const nearVertical = result.lines.some((l) => {
      const deg = (Math.abs(l.theta) * 180) / Math.PI;
      // vertical line in standard Hough ≈ 0° or 180°
      return deg < 15 || deg > 165;
    });
    expect(nearVertical).toBe(true);
  });

  it("downsamples large images", () => {
    const img = verticalLineImage(800, 600, 400);
    const result = runHough(img, {
      ...defaultHoughParams(),
      mode: "lines",
      maxSide: 200,
      threshold: 30,
      blurRadius: 0,
      t1: 20,
      t2: 60,
    });
    expect(result.scale).toBeLessThan(1);
    expect(Math.max(result.workingWidth, result.workingHeight)).toBeLessThanOrEqual(200);
    expect(result.sourceWidth).toBe(800);
  });
});

describe("hough-detect circles", () => {
  it("detects a filled circle near expected center/radius", () => {
    const cx = 48;
    const cy = 48;
    const r = 22;
    const img = filledCircleImage(96, 96, cx, cy, r);
    const result = runHough(img, {
      ...defaultHoughParams(),
      mode: "circles",
      blurRadius: 1,
      t1: 30,
      t2: 90,
      dp: 1,
      minDist: 10,
      param1: 40,
      param2: 8,
      minRadius: 14,
      maxRadius: 30,
      maxCircles: 5,
      maxSide: 512,
    });
    expect(result.circles.length).toBeGreaterThan(0);
    const best = result.circles[0]!;
    expect(Math.hypot(best.x - cx, best.y - cy)).toBeLessThan(8);
    expect(Math.abs(best.r - r)).toBeLessThan(6);
  });
});

describe("hough-detect overlay & export", () => {
  it("builds export payload with params and detections", () => {
    const img = verticalLineImage(64, 64, 32);
    const result = runHough(img, {
      ...defaultHoughParams(),
      mode: "lines",
      blurRadius: 0,
      t1: 20,
      t2: 60,
      threshold: 30,
    });
    const payload = buildHoughExport(result);
    expect(payload.toolId).toBe("hough-detect");
    expect(payload.version).toBe(1);
    expect(payload.params.mode).toBe("lines");
    expect(payload.detections.lines.length).toBe(result.lines.length);
  });

  it("overlay paints non-black pixels when lines found", () => {
    const img = verticalLineImage(64, 64, 32);
    const result = runHough(img, {
      ...defaultHoughParams(),
      mode: "lines",
      blurRadius: 0,
      t1: 20,
      t2: 60,
      threshold: 30,
    });
    expect(result.lines.length).toBeGreaterThan(0);
    const over = overlayHoughResult(img, result, { lineRgb: [0, 255, 0] });
    let green = 0;
    for (let i = 0; i < over.data.length; i += 4) {
      if (over.data[i + 1]! === 255 && over.data[i]! === 0) green++;
    }
    expect(green).toBeGreaterThan(0);
  });
});
