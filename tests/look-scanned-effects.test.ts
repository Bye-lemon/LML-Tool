import { describe, expect, it } from "vitest";
import {
  applyPreset,
  createRng,
  defaultScanParams,
  fnv1a64,
  runScanEffects,
  validateScanParams,
} from "../src/lib/look-scanned";
import { cloneImageData, grayscale, paperTone } from "../src/lib/look-scanned/effects";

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

describe("fnv1a64", () => {
  it("is deterministic for the same bytes", () => {
    const a = new TextEncoder().encode("hello");
    expect(fnv1a64(a)).toBe(fnv1a64(a));
    expect(fnv1a64(a)).not.toBe(fnv1a64(new TextEncoder().encode("world")));
  });
});

describe("createRng", () => {
  it("forks independently from the same seed path", () => {
    const a = createRng("42");
    const b = createRng("42");
    expect(a.float64()).toBe(b.float64());
    const f1 = a.fork();
    const f2 = b.fork();
    expect(f1.float64()).toBe(f2.float64());
  });
});

describe("validateScanParams", () => {
  it("accepts defaults", () => {
    expect(validateScanParams(defaultScanParams())).toBeNull();
  });

  it("rejects out-of-range values", () => {
    expect(validateScanParams({ ...defaultScanParams(), dpi: 10 })).toMatch(/dpi/);
    expect(validateScanParams({ ...defaultScanParams(), skew: 50 })).toMatch(/skew/);
    expect(validateScanParams({ ...defaultScanParams(), jpegQuality: 0 })).toMatch(/jpegQuality/);
  });
});

describe("applyPreset", () => {
  it("returns medium preset values", () => {
    const p = applyPreset("medium");
    expect(p.skew).toBe(1.5);
    expect(p.noise).toBe(0.2);
    expect(p.jpegQuality).toBe(45);
  });
});

describe("runScanEffects", () => {
  it("is deterministic for the same seed", () => {
    const src = solidImage(24, 24, 200, 180, 160);
    const params = { ...defaultScanParams(), blur: 0.5, noise: 0.2, skew: 1 };
    const a = runScanEffects(src, params, "seed-a");
    const b = runScanEffects(src, params, "seed-a");
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it("changes output when seed changes", () => {
    const src = solidImage(24, 24, 200, 180, 160);
    const params = { ...defaultScanParams(), noise: 0.3, skew: 2 };
    const a = runScanEffects(src, params, "seed-1");
    const b = runScanEffects(src, params, "seed-2");
    expect(Array.from(a.data)).not.toEqual(Array.from(b.data));
  });

  it("disables numeric stages at 0", () => {
    const src = solidImage(16, 16, 128, 64, 32);
    const base = {
      ...defaultScanParams(),
      grayscale: false,
      paperTone: 0,
      noise: 0,
      blur: 0,
      edgeShadow: 0,
      skew: 0,
    };
    const out = runScanEffects(src, base, "x");
    expect(Array.from(out.data)).toEqual(Array.from(src.data));
  });

  it("does not mutate the source ImageData", () => {
    const src = solidImage(12, 12, 10, 20, 30);
    const before = cloneImageData(src);
    runScanEffects(src, defaultScanParams(), "mut");
    expect(Array.from(src.data)).toEqual(Array.from(before.data));
  });
});

describe("effects", () => {
  it("grayscale equalizes channels", () => {
    const src = solidImage(4, 4, 255, 0, 0);
    const out = grayscale(src);
    expect(out.data[0]).toBe(out.data[1]);
    expect(out.data[1]).toBe(out.data[2]);
  });

  it("paperTone pulls white toward warm paper", () => {
    const src = solidImage(4, 4, 255, 255, 255);
    const out = paperTone(src, 1);
    expect(out.data[0]).toBeLessThan(255);
    expect(out.data[0]).toBeGreaterThan(out.data[2]!);
  });
});
