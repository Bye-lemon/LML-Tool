// @vitest-environment node
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { inspectFont, layoutFonts, loadFont, shapeText, type LoadedFont } from "../src/lib/font-lab/engine";
import { alignmentShift, positionRuns, splitRuns, validateParams } from "../src/lib/font-lab/layout";
import { buildFontReport, buildPillowScript, layoutSvg } from "../src/lib/font-lab/export";
import { DEFAULT_PARAMS, type FontSlot, type LabParams } from "../src/lib/font-lab/types";

const files = {
  cjk: "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
  latin: "node_modules/@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2",
};
const read = (path: string) => Uint8Array.from(readFileSync(path)).buffer;
let fonts: Record<FontSlot, LoadedFont>;
beforeAll(() => {
  fonts = { cjk: loadFont(read(files.cjk), "noto.woff2"), latin: loadFont(read(files.latin), "geist.woff2") };
});

// Convert the installed OFL WOFFs to a standards-based TTC fixture; no system fonts needed.
function makeTtc(): ArrayBuffer {
  const sources = [files.latin, files.cjk].map((path) => Buffer.from(read(path.replace(/2$/, ""))));
  const faces = sources.map((source) => {
    const count = source.readUInt16BE(12);
    const tables = Array.from({ length: count }, (_, i) => {
      const start = 44 + i * 20;
      const offset = source.readUInt32BE(start + 4),
        compressed = source.readUInt32BE(start + 8),
        length = source.readUInt32BE(start + 12);
      const bytes = source.subarray(offset, offset + compressed);
      return {
        tag: source.subarray(start, start + 4),
        length,
        checksum: source.readUInt32BE(start + 16),
        bytes: compressed < length ? inflateSync(bytes) : bytes,
      };
    });
    return { source, count, tables, size: 12 + count * 16 + tables.reduce((sum, t) => sum + ((t.length + 3) & ~3), 0) };
  });
  const output = Buffer.alloc(20 + faces.reduce((sum, face) => sum + face.size, 0));
  output.write("ttcf");
  output.writeUInt32BE(0x10000, 4);
  output.writeUInt32BE(2, 8);
  let faceStart = 20;
  faces.forEach((face, index) => {
    output.writeUInt32BE(faceStart, 12 + index * 4);
    face.source.copy(output, faceStart, 4, 8);
    output.writeUInt16BE(face.count, faceStart + 4);
    let tableStart = faceStart + 12 + face.count * 16;
    face.tables.forEach((table, i) => {
      const record = faceStart + 12 + i * 16;
      table.tag.copy(output, record);
      output.writeUInt32BE(table.checksum, record + 4);
      output.writeUInt32BE(tableStart, record + 8);
      output.writeUInt32BE(table.length, record + 12);
      table.bytes.copy(output, tableStart);
      tableStart += (table.length + 3) & ~3;
    });
    faceStart += face.size;
  });
  return Uint8Array.from(output).buffer;
}

describe("real font parsing", () => {
  it("reads separate Unicode and glyph counts and signed metrics from the bundled OFL files", () => {
    expect(fonts.cjk.info.unitsPerEm).toBe(1000);
    expect(fonts.cjk.info.glyphCount).toBe(8248);
    expect(fonts.cjk.info.characterCount).toBe(7946); // U+FFFF maps to .notdef
    expect(fonts.latin.info.glyphCount).toBe(683);
    expect(fonts.latin.info.characterCount).toBe(538);
    expect(fonts.cjk.info.metrics.hhea).toEqual({ ascent: 1160, descent: -288, lineGap: 0 });
    expect(fonts.latin.info.metrics.hhea).toEqual({ ascent: 920, descent: -220, lineGap: 100 });
    expect(fonts.latin.info.metrics.win!.descent).toBeLessThanOrEqual(0);
    expect(fonts.cjk.info.coverage.reduce((sum, category) => sum + category.count, 0)).toBe(
      fonts.cjk.info.characterCount,
    );
  });
  it("reads WOFF and WOFF2 with identical metrics", () => {
    const woff = loadFont(read(files.cjk.replace(/2$/, "")), "noto.woff");
    expect(woff.info.metrics).toEqual(fonts.cjk.info.metrics);
    expect(woff.info.characterCount).toBe(fonts.cjk.info.characterCount);
  });
  it("selects distinct TTC faces and rejects invalid face indices", () => {
    const collection = loadFont(makeTtc(), "pair.ttc");
    expect(collection.info.faces).toHaveLength(2);
    const second = inspectFont(collection.fonts, 1, "pair.ttc", collection.info.fileSize);
    expect(second.glyphCount).toBe(8248);
    expect(second.metrics).toEqual(fonts.cjk.info.metrics);
    expect(collection.info.glyphCount).toBe(683);
    const selected = loadFont(makeTtc(), "pair.ttc", 1);
    expect(selected.info.faceIndex).toBe(1);
    expect(selected.info.glyphCount).toBe(8248);
    expect(selected.font).toBe(selected.fonts[1]);
    expect(() => loadFont(makeTtc(), "pair.ttc", 2)).toThrow("索引");
    expect(() => inspectFont(collection.fonts, 2, "pair.ttc", 100)).toThrow("索引");
  });
  it("rejects malformed fonts and oversized declared decompression before parsing", () => {
    expect(() => loadFont(new ArrayBuffer(0), "empty.ttf")).toThrow("非空");
    expect(() => loadFont(new Uint8Array([1, 2, 3, 4]).buffer, "bad.ttf")).toThrow();
    const compressed = new Uint8Array(24);
    compressed.set(new TextEncoder().encode("wOF2"));
    new DataView(compressed.buffer).setUint32(16, 256 * 1024 * 1024);
    expect(() => loadFont(compressed.buffer, "oversized.woff2")).toThrow("128 MiB");
  });
});

describe("mixed typography", () => {
  it("keeps combining characters and CJK supplementary-plane characters intact", () => {
    const runs = splitRuns("Ae\u0301中𠀀。\nA!", "latin");
    expect(runs.map((r) => [r.text, r.slot, r.line])).toEqual([
      ["A", "latin", 0],
      ["e\u0301", "latin", 0],
      ["中", "cjk", 0],
      ["𠀀", "cjk", 0],
      ["。", "cjk", 0],
      ["A", "latin", 1],
      ["!", "latin", 1],
    ]);
    expect(splitRuns("!", "cjk")[0].slot).toBe("cjk");
  });
  it("uses correct y-down offset signs for all alignment strategies", () => {
    const cjk = { ascent: 58, descent: -14, lineGap: 0 },
      latin = { ascent: 46, descent: -11, lineGap: 0 };
    const cInk = { minX: 0, minY: -4, maxX: 40, maxY: 38 },
      lInk = { minX: 0, minY: 0, maxX: 25, maxY: 35 };
    expect(alignmentShift("baseline", cjk, latin, cInk, lInk)).toBe(0);
    expect(alignmentShift("ascender", cjk, latin, cInk, lInk)).toBe(-12);
    expect(alignmentShift("metric-center", cjk, latin, cInk, lInk)).toBe(-4.5);
    expect(alignmentShift("ink-top", cjk, latin, cInk, lInk)).toBe(-3);
    expect(alignmentShift("ink-center", cjk, latin, cInk, lInk)).toBe(0.5);
  });
  it("aligns real ink centers, reports pixel values, and keeps calibration stable when text changes", () => {
    const result = layoutFonts(fonts, DEFAULT_PARAMS);
    const c = result.references.cjk!,
      l = result.references.latin!;
    expect(-(c.maxY + c.minY) / 2).toBeCloseTo(result.adjusted.latinShift - (l.maxY + l.minY) / 2);
    expect(layoutFonts(fonts, { ...DEFAULT_PARAMS, text: "换字 descenders gy" }).adjusted.latinShift).toBe(
      result.adjusted.latinShift,
    );
    expect(result.adjusted.runs.filter((r) => r.slot === "latin").every((r) => r.scale === 0.048)).toBe(true);
    expect(result.suggestedScale).toBeGreaterThan(0);
  });
  it("applies real kerning and ligatures inside a run", () => {
    const on = shapeText(fonts.latin.font, "AV", DEFAULT_PARAMS);
    const off = shapeText(fonts.latin.font, "AV", { kerning: false, ligatures: true });
    expect(on.advance).toBeLessThan(off.advance);
    const lig = shapeText(fonts.latin.font, "fi", DEFAULT_PARAMS);
    const noLig = shapeText(fonts.latin.font, "fi", { kerning: true, ligatures: false });
    expect(lig.glyphs.length).toBeLessThan(noLig.glyphs.length);
  });
  it("exposes .notdef and never silently selects a system font", () => {
    const pair = { cjk: fonts.latin, latin: fonts.latin };
    const result = layoutFonts(pair, { ...DEFAULT_PARAMS, text: "中文A", alignment: "baseline", fallback: false });
    expect(result.adjusted.runs[0].missing).toEqual([0x4e2d, 0x6587]);
    expect(result.adjusted.runs[0].glyphs[0].id).toBe(0);
    expect(result.warnings.some((w) => w.includes("缺少 2 个码点"))).toBe(true);
    const recovered = layoutFonts(
      { cjk: fonts.latin, latin: fonts.cjk },
      { ...DEFAULT_PARAMS, text: "中文", alignment: "baseline" },
    );
    expect(recovered.adjusted.runs[0].fallback).toBe(true);
    expect(recovered.adjusted.runs[0].missing).toEqual([]);
  });
  it("handles blank reference and blank text without NaN, and warns about short leading", () => {
    const blank = layoutFonts(fonts, { ...DEFAULT_PARAMS, cjkReference: " ", text: "  \n" });
    expect(blank.warnings.some((w) => w.includes("无可见轮廓"))).toBe(true);
    expect(Number.isFinite(blank.adjusted.height)).toBe(true);
    const overlap = layoutFonts(fonts, { ...DEFAULT_PARAMS, text: "国Ag\n国Ag", lineHeight: 0.5 });
    expect(overlap.adjusted.inkOverlap).toBe(true);
    expect(layoutFonts(fonts, { ...DEFAULT_PARAMS, text: "" }).adjusted.runs).toHaveLength(0);
  });
  it("preserves advance width and negative bearings with safe preview bounds", () => {
    const row = positionRuns(
      [
        {
          text: "f",
          slot: "latin",
          fallback: false,
          missing: [],
          line: 0,
          glyphs: [],
          advance: 500,
          bounds: { minX: -100, minY: -250, maxX: 700, maxY: 800 },
        },
      ],
      { ...DEFAULT_PARAMS, fontSize: 100 },
      { cjk: { ascent: 80, descent: -20, lineGap: 0 }, latin: { ascent: 80, descent: -20, lineGap: 0 } },
      { cjk: 1000, latin: 1000 },
      -100,
    );
    const run = row.runs[0];
    expect(run.x + run.bounds!.minX * run.scale).toBe(24);
    expect(run.baseline - run.bounds!.maxY * run.scale).toBe(28);
    expect(run.advance * run.scale).toBe(50);
    expect((run.bounds!.maxX - run.bounds!.minX) * run.scale).toBe(80);
  });
  it("enforces numerical and text limits", () => {
    expect(() => validateParams({ ...DEFAULT_PARAMS, fontSize: NaN })).toThrow("字号");
    expect(() => validateParams({ ...DEFAULT_PARAMS, text: "a".repeat(1001) })).toThrow("1000");
    expect(() => validateParams({ ...DEFAULT_PARAMS, text: "\n".repeat(12) })).toThrow("12 行");
  });
});

describe("portable exports", () => {
  it("exports self-contained paths and sanitized metadata with togglable guide lines", () => {
    const result = layoutFonts(fonts, { ...DEFAULT_PARAMS, text: '<script>&"中文' });
    const svg = layoutSvg(result.adjusted, false, false);
    expect(svg).toContain("<path d=");
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("stroke-dasharray");
    expect(layoutSvg(result.adjusted, true, true)).toContain("stroke-dasharray");
  });
  it("keeps export baseline, metrics and Python data consistent including Unicode quotes", () => {
    const params: LabParams = { ...DEFAULT_PARAMS, text: "中文 ' \\\nTrue False None <tag>" };
    const result = layoutFonts(fonts, params);
    const pair = { cjk: fonts.cjk.info, latin: fonts.latin.info };
    const report = buildFontReport(params, pair, result);
    expect(report.resolvedLatinShift).toBe(result.adjusted.latinShift);
    expect(report.runs[0].advance).toBeCloseTo(result.adjusted.runs[0].advance * result.adjusted.runs[0].scale);
    const script = buildPillowScript(params, pair, result);
    const embedded = script.match(/^CONFIG = json.loads\((.*)\)$/m)![1];
    expect(JSON.parse(JSON.parse(embedded)).params.text).toBe(params.text);
    expect(script).toContain('anchor="ls"');
    expect(script).toContain("probe.textlength");
    expect(script).toContain("cv2.COLOR_RGB2BGR");
  });
});
