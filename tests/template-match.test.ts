import { describe, expect, it } from "vitest";
import {
  matchTemplate,
  matchTemplateMultiscale,
  scoreMapToHeatmap,
  type TemplateMatchMethod,
} from "../src/lib/template-match";


const METHODS: TemplateMatchMethod[] = ["sqdiff_normed", "ccorr_normed", "ccoeff_normed"];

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

function uniquePatternImage(w: number, h: number): ImageData {
  const img = solidImage(w, h, 20, 20, 20);
  for (let y = 10; y < 34; y++) {
    for (let x = 14; x < 38; x++) {
      const o = (y * w + x) * 4;
      const t = ((x - 14) * 7 + (y - 10) * 11) % 200;
      img.data[o] = 40 + t;
      img.data[o + 1] = 90 + ((t * 3) % 120);
      img.data[o + 2] = 160 - (t % 80);
    }
  }
  for (let y = 40; y < 52; y++) {
    for (let x = 6; x < 20; x++) {
      const o = (y * w + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 40;
      img.data[o + 2] = 200;
    }
  }
  return img;
}

function cutPatch(src: ImageData, x: number, y: number, pw: number, ph: number): ImageData {
  const data = new Uint8ClampedArray(pw * ph * 4);
  for (let dy = 0; dy < ph; dy++) {
    for (let dx = 0; dx < pw; dx++) {
      const si = ((y + dy) * src.width + (x + dx)) * 4;
      const di = (dy * pw + dx) * 4;
      data[di] = src.data[si]!;
      data[di + 1] = src.data[si + 1]!;
      data[di + 2] = src.data[si + 2]!;
      data[di + 3] = 255;
    }
  }
  return new ImageData(data, pw, ph);
}

describe("template-match", () => {
  it.each(METHODS)("needle cut from haystack finds correct offset (%s)", (method) => {
    const hay = uniquePatternImage(64, 64);
    const x0 = 18;
    const y0 = 22;
    const pw = 14;
    const ph = 12;
    const needle = cutPatch(hay, x0, y0, pw, ph);

    const result = matchTemplate(hay, needle, method);
    expect(result.width).toBeGreaterThan(0);
    expect(Math.abs(result.bestX - x0)).toBeLessThanOrEqual(1);
    expect(Math.abs(result.bestY - y0)).toBeLessThanOrEqual(1);

    if (method === "sqdiff_normed") expect(result.bestScore).toBeLessThan(0.05);
    else expect(result.bestScore).toBeGreaterThan(0.95);
  });

  it.each(METHODS)("uniform images do not throw (%s)", (method) => {
    const hay = solidImage(32, 32, 128, 128, 128);
    const needle = solidImage(8, 8, 128, 128, 128);
    expect(() => matchTemplate(hay, needle, method)).not.toThrow();
    const result = matchTemplate(hay, needle, method);
    expect(result.scoreMap.length).toBe((32 - 8 + 1) * (32 - 8 + 1));
    expect(Number.isFinite(result.bestScore)).toBe(true);
    expect(() => scoreMapToHeatmap(result.scoreMap, result.width, result.height, method)).not.toThrow();
  });

  it("multiscale returns scale field and runs", () => {
    const hay = uniquePatternImage(80, 80);
    const needle = cutPatch(hay, 30, 25, 16, 14);
    const result = matchTemplateMultiscale(hay, needle, "ccoeff_normed", [0.9, 1, 1.1]);
    expect(result.scale).toBeDefined();
    expect(Number.isFinite(result.bestScore)).toBe(true);
    expect(Math.abs(result.bestX - 30)).toBeLessThanOrEqual(2);
    expect(Math.abs(result.bestY - 25)).toBeLessThanOrEqual(2);
  });
});
