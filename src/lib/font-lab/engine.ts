import type { Font } from "fontkit";
import { create, registerFormat, registerShaper } from "fontkit/core";
import { TTFFont } from "fontkit/formats/TTFFont";
import { WOFFFont } from "fontkit/formats/WOFFFont";
import { WOFF2Font } from "fontkit/formats/WOFF2Font";
import { TrueTypeCollection } from "fontkit/formats/TrueTypeCollection";
import { HangulShaper } from "fontkit/shapers/HangulShaper";
import { alignmentShift, isCjk, positionRuns, scaleBounds, splitRuns, validateParams } from "./layout";
import type { Bounds, FontInfo, FontMetrics, FontSlot, LabParams, LabResult, ShapedRun } from "./types";

// The aggregate "fontkit" entry pulls in every shaper and the macOS DFont reader. Register only
// the formats the picker accepts (TTF/OTF/WOFF/WOFF2/TTC) plus Hangul; unregistered scripts
// shape through fontkit's DefaultShaper, matching the lab's LTR-only boundary.
registerFormat(TTFFont);
registerFormat(WOFFFont);
registerFormat(WOFF2Font);
registerFormat(TrueTypeCollection);
registerShaper(HangulShaper);

export const MAX_FONT_BYTES = 64 * 1024 * 1024;
const MAX_DECODED_BYTES = 128 * 1024 * 1024;
export interface LoadedFont {
  fonts: Font[];
  font: Font;
  info: FontInfo;
}
const slots: FontSlot[] = ["cjk", "latin"];
const finiteBounds = (b: Bounds): Bounds | null =>
  Object.values(b).every(Number.isFinite) && b.maxX >= b.minX && b.maxY > b.minY
    ? { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }
    : null;

/** Each metric source is labeled with its raw SFNT table. fontkit 3 reports its effective
 * ascent/descent (the OS/2 typo metrics when USE_TYPO_METRICS is set) and never exposes the v0
 * OS/2 Windows metrics, so read both tables by spec offsets. _getTableStream is isolated here,
 * version-pinned and covered by real-font tests.
 */
function readTable<T>(font: Font, tag: string, minLength: number, decode: (view: DataView) => T | null): T | null {
  const length = font.directory.tables[tag]?.length ?? 0;
  if (length < minLength) return null;
  const stream = font._getTableStream(tag);
  if (!stream) return null;
  const pos = stream.pos;
  try {
    const bytes = stream.readBuffer(length);
    return decode(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } finally {
    stream.pos = pos;
  }
}

function readHhea(font: Font) {
  return readTable(font, "hhea", 36, (d) => ({
    ascent: d.getInt16(4),
    descent: d.getInt16(6),
    lineGap: d.getInt16(8),
  }));
}

function readOs2(font: Font) {
  return readTable(font, "OS/2", 64, (d) => {
    const v2 = d.byteLength >= 90 && d.getUint16(0) >= 2;
    return {
      useTypo: Boolean(d.getUint16(62) & 128),
      typo: d.byteLength >= 78 ? { ascent: d.getInt16(68), descent: d.getInt16(70), lineGap: d.getInt16(72) } : null,
      win: d.byteLength >= 78 ? { ascent: d.getUint16(74), descent: -d.getUint16(76), lineGap: 0 } : null,
      xHeight: v2 ? d.getInt16(86) || null : null,
      capHeight: v2 ? d.getInt16(88) || null : null,
    };
  });
}

export function inspectFont(fonts: Font[], index: number, fileName: string, fileSize: number): FontInfo {
  if (!Number.isInteger(index) || index < 0 || index >= fonts.length) throw new Error("字面索引无效");
  const font = fonts[index];
  const decoded = Object.values(font.directory.tables).reduce(
    (sum, t) => sum + Math.max(t.length, t.transformLength ?? 0),
    0,
  );
  if (!Number.isFinite(decoded) || decoded > MAX_DECODED_BYTES) throw new Error("字体解压后超过 128 MiB，无法载入");
  const upem = font.unitsPerEm; // also makes WOFF2 table offsets available
  if (!Number.isFinite(upem) || upem <= 0 || !Number.isFinite(font.numGlyphs))
    throw new Error("字体缺少有效的 head / maxp 表");
  const os2 = readOs2(font);
  const characters = [...new Set(font.characterSet)].filter(
    (cp) => cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && font.hasGlyphForCodePoint(cp),
  );
  const counts = [0, 0, 0, 0];
  for (const cp of characters) {
    const char = String.fromCodePoint(cp);
    const category = isCjk(char) ? 0 : /\p{Script=Latin}/u.test(char) ? 1 : cp > 0xffff ? 2 : 3;
    counts[category]++;
  }
  const hhea = readHhea(font) ?? { ascent: font.ascent, descent: font.descent, lineGap: font.lineGap };
  if (!Object.values(hhea).every(Number.isFinite)) throw new Error("字体的 hhea 度量无效");
  return {
    fileName,
    fileSize,
    format: fonts.length > 1 ? `TTC · ${font.type}` : font.type,
    faceIndex: index,
    faces: fonts.map((face, i) => face.fullName || face.postscriptName || `Face ${i}`),
    family: font.familyName || "未命名字体",
    subfamily: font.subfamilyName || "—",
    postscriptName: font.postscriptName || "—",
    version: font.version || "—",
    unitsPerEm: upem,
    characterCount: characters.length,
    glyphCount: font.numGlyphs,
    coverage: ["CJK／全角", "拉丁字母", "其他补充平面", "其他 BMP"].map((label, i) => ({ label, count: counts[i] })),
    metrics: { hhea, typo: os2?.typo ?? null, win: os2?.win ?? null },
    useTypoMetrics: os2?.useTypo ?? false,
    capHeight: os2?.capHeight ?? null,
    xHeight: os2?.xHeight ?? null,
    bbox: { minX: font.bbox.minX, minY: font.bbox.minY, maxX: font.bbox.maxX, maxY: font.bbox.maxY },
    axes: Object.entries(font.variationAxes).map(([tag, axis]) => ({
      tag,
      min: axis.min,
      default: axis.default,
      max: axis.max,
    })),
  };
}

export function loadFont(buffer: ArrayBuffer, name: string, faceIndex = 0): LoadedFont {
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_FONT_BYTES)
    throw new Error("请选择非空且不超过 64 MiB 的字体文件");
  const bytes = new Uint8Array(buffer);
  const signature = new TextDecoder("ascii").decode(bytes.subarray(0, 4));
  if (signature === "ttcf" && (bytes.length < 12 || new DataView(buffer).getUint32(8) > 64))
    throw new Error("TTC 集合最多支持 64 个字面");
  if (
    (signature === "wOFF" || signature === "wOF2") &&
    (bytes.length < 20 || new DataView(buffer).getUint32(16) > MAX_DECODED_BYTES)
  )
    throw new Error("压缩字体声明大小超过 128 MiB 或文件不完整");
  const created = create(bytes);
  const fonts = "fonts" in created ? created.fonts : [created];
  if (!fonts.length || fonts.length > 64) throw new Error("字体集合为空或字面过多");
  return { fonts, font: fonts[faceIndex], info: inspectFont(fonts, faceIndex, name, buffer.byteLength) };
}

function codepoints(text: string): number[] {
  return [...new Set(Array.from(text, (c) => c.codePointAt(0)!))];
}
// Joiners and variation selectors do not require standalone cmap glyphs.
function needsGlyph(cp: number): boolean {
  return cp !== 0x200d && cp !== 0x200c && !(cp >= 0xfe00 && cp <= 0xfe0f) && !(cp >= 0xe0100 && cp <= 0xe01ef);
}
const missingIn = (font: Font, text: string) =>
  codepoints(text).filter((cp) => needsGlyph(cp) && !font.hasGlyphForCodePoint(cp));

export function shapeText(
  font: Font,
  text: string,
  params: Pick<LabParams, "kerning" | "ligatures">,
): Pick<ShapedRun, "glyphs" | "advance" | "bounds"> {
  const run = font.layout(
    text,
    { kern: params.kerning, liga: params.ligatures, clig: params.ligatures },
    undefined,
    undefined,
    "ltr",
  );
  let x = 0,
    y = 0;
  let bounds: Bounds | null = null;
  const glyphs = run.glyphs.map((glyph, i) => {
    const pos = run.positions[i];
    const gx = x + pos.xOffset,
      gy = y + pos.yOffset;
    const b = finiteBounds(glyph.bbox);
    if (b)
      bounds = {
        minX: Math.min(bounds?.minX ?? Infinity, gx + b.minX),
        minY: Math.min(bounds?.minY ?? Infinity, gy + b.minY),
        maxX: Math.max(bounds?.maxX ?? -Infinity, gx + b.maxX),
        maxY: Math.max(bounds?.maxY ?? -Infinity, gy + b.maxY),
      };
    x += pos.xAdvance;
    y += pos.yAdvance;
    return { id: glyph.id, path: glyph.path.toSVG(), x: gx, y: gy };
  });
  if (!Number.isFinite(x) || glyphs.length > 4000) throw new Error("字形布局过大或包含无效坐标");
  return { glyphs, advance: x, bounds };
}

export function layoutFonts(fonts: Record<FontSlot, LoadedFont>, params: LabParams): LabResult {
  validateParams(params);
  const warnings: string[] = [];
  const metrics = {} as Record<FontSlot, FontMetrics>;
  const upem = { cjk: fonts.cjk.info.unitsPerEm, latin: fonts.latin.info.unitsPerEm };
  const references = {} as Record<FontSlot, Bounds | null>;
  for (const slot of slots) {
    const info = fonts[slot].info;
    const scale = (params.fontSize * (slot === "latin" ? params.latinScale : 1)) / info.unitsPerEm;
    const metric = info.metrics[params.metricSource] ?? info.metrics.hhea!;
    if (!info.metrics[params.metricSource]) warnings.push(`${slot === "cjk" ? "CJK" : "西文"}缺少所选度量，使用 hhea`);
    metrics[slot] = { ascent: metric.ascent * scale, descent: metric.descent * scale, lineGap: metric.lineGap * scale };
    const ref = slot === "cjk" ? params.cjkReference : params.latinReference;
    const missing = missingIn(fonts[slot].font, ref);
    references[slot] = missing.length ? null : scaleBounds(shapeText(fonts[slot].font, ref, params).bounds, scale);
    if (missing.length) warnings.push(`${slot === "cjk" ? "CJK" : "西文"}参考字缺字，请更换参考字`);
    if (info.axes.length) warnings.push(`${info.family} 为可变字体：本次使用默认轴值`);
  }
  const chunks: { text: string; slot: FontSlot; line: number; fallback: boolean }[] = [];
  for (const item of splitRuns(params.text, params.punctuation)) {
    let slot = item.slot;
    const other = slot === "cjk" ? "latin" : "cjk";
    if (
      params.fallback &&
      missingIn(fonts[slot].font, item.text).length &&
      !missingIn(fonts[other].font, item.text).length
    )
      slot = other;
    const fallback = slot !== item.slot;
    const previous = chunks.at(-1);
    if (previous && previous.line === item.line && previous.slot === slot && previous.fallback === fallback)
      previous.text += item.text;
    else chunks.push({ ...item, slot, fallback });
  }
  const runs: ShapedRun[] = chunks.map((chunk) => ({
    ...chunk,
    missing: missingIn(fonts[chunk.slot].font, chunk.text),
    ...shapeText(fonts[chunk.slot].font, chunk.text, params),
  }));
  const missing = [...new Set(runs.flatMap((r) => r.missing))];
  if (missing.length)
    warnings.push(
      `缺少 ${missing.length} 个码点：${missing
        .slice(0, 16)
        .map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")} ${String.fromCodePoint(cp)}`)
        .join(" · ")}。预览显示 .notdef，不使用系统字体。`,
    );
  if (runs.some((r) => r.fallback)) warnings.push("部分字符已使用另一槽位字体，详见分段数据的回退标记。");
  if (/[\p{Script=Arabic}\p{Script=Hebrew}\u202a-\u202e\u2066-\u2069]/u.test(params.text))
    warnings.push("本实验室按从左到右横排，不实现双向段落布局。");
  if (/\p{Extended_Pictographic}/u.test(params.text))
    warnings.push("彩色 Emoji 仅检查覆盖并尝试单色轮廓，不保证彩色或序列呈现。");
  let shift = params.latinOffset;
  try {
    shift += alignmentShift(params.alignment, metrics.cjk, metrics.latin, references.cjk, references.latin);
  } catch (e) {
    warnings.push(`${e instanceof Error ? e.message : String(e)}；当前采用共用基线加手动偏移。`);
  }
  const adjusted = positionRuns(runs, params, metrics, upem, shift);
  if (adjusted.inkOverlap) warnings.push("当前行距导致相邻行的字形垂直范围重叠，请增加行距。");
  const cHeight = references.cjk ? references.cjk.maxY - references.cjk.minY : 0;
  const lHeight = references.latin ? (references.latin.maxY - references.latin.minY) / params.latinScale : 0;
  return {
    baseline: positionRuns(runs, params, metrics, upem, 0),
    adjusted,
    warnings,
    suggestedScale: cHeight > 0 && lHeight > 0 ? cHeight / lHeight : null,
    references,
  };
}
