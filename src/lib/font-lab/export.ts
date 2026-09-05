import type { FontInfo, FontSlot, LabParams, LabResult, LayoutRow } from "./types";

const xml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const n = (v: number) => Number(v.toFixed(3));
export const SLOT_COLORS = { cjk: "#171717", latin: "#0070f3" };

export function layoutSvg(row: LayoutRow, guides: boolean, boxes: boolean): string {
  const content = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${row.width}" height="${row.height}" viewBox="0 0 ${row.width} ${row.height}" role="img"><title>字体混排预览</title><rect width="100%" height="100%" fill="#fff"/>`,
  ];
  if (guides)
    for (let line = 0; line < row.lineCount; line++) {
      const y = n(row.firstBaseline + line * row.lineStep);
      content.push(`<path d="M12 ${y}H${row.width - 12}" stroke="#d97706" stroke-width="1" stroke-dasharray="5 4"/>`);
    }
  for (const run of row.runs) {
    const color = run.missing.length ? "#b91c1c" : SLOT_COLORS[run.slot];
    if (guides) {
      for (const y of [run.baseline - run.ascent, run.baseline - run.descent])
        content.push(
          `<path d="M${n(run.x)} ${n(y)}h${n(run.advance * run.scale)}" stroke="${color}" opacity=".3" stroke-dasharray="3 3"/>`,
        );
      if (run.slot === "latin")
        content.push(
          `<path d="M${n(run.x)} ${n(run.baseline)}h${n(run.advance * run.scale)}" stroke="${color}" opacity=".6"/>`,
        );
    }
    if (boxes && run.bounds)
      content.push(
        `<rect x="${n(run.x + run.bounds.minX * run.scale)}" y="${n(run.baseline - run.bounds.maxY * run.scale)}" width="${n((run.bounds.maxX - run.bounds.minX) * run.scale)}" height="${n((run.bounds.maxY - run.bounds.minY) * run.scale)}" fill="${color}" fill-opacity=".035" stroke="${color}" stroke-opacity=".35"/>`,
      );
    content.push(`<g fill="${color}"><title>${xml(run.text)} · ${run.slot}${run.fallback ? " · 回退" : ""}</title>`);
    for (const glyph of run.glyphs)
      content.push(
        `<path d="${xml(glyph.path)}" transform="translate(${n(run.x + glyph.x * run.scale)} ${n(run.baseline - glyph.y * run.scale)}) scale(${run.scale} ${-run.scale})"/>`,
      );
    content.push("</g>");
  }
  content.push("</svg>");
  return content.join("");
}

export function buildFontReport(params: LabParams, fonts: Record<FontSlot, FontInfo>, result: LabResult) {
  return {
    schema: "lml-tool/font-lab@1",
    engine: "fontkit@2.0.4",
    coordinateSystem: "pixels; x right, y down; descender metrics signed",
    params,
    fonts,
    warnings: result.warnings,
    resolvedLatinShift: result.adjusted.latinShift,
    runs: result.adjusted.runs.map((r) => ({
      text: r.text,
      slot: r.slot,
      fallback: r.fallback,
      missing: r.missing,
      line: r.line,
      x: r.x,
      baseline: r.baseline,
      fontSize: r.size,
      advance: r.advance * r.scale,
      inkBounds: r.bounds && {
        left: r.x + r.bounds.minX * r.scale,
        top: r.baseline - r.bounds.maxY * r.scale,
        right: r.x + r.bounds.maxX * r.scale,
        bottom: r.baseline - r.bounds.minY * r.scale,
      },
      glyphIds: r.glyphs.map((g) => g.id),
    })),
  };
}

export function buildPillowScript(params: LabParams, fonts: Record<FontSlot, FontInfo>, result: LabResult): string {
  const config = {
    params,
    fonts: {
      cjk: { index: fonts.cjk.faceIndex, name: fonts.cjk.fileName },
      latin: { index: fonts.latin.faceIndex, name: fonts.latin.fileName },
    },
    runs: result.adjusted.runs.map((r) => ({ text: r.text, slot: r.slot, line: r.line })),
  };
  // JSON inside a Python string literal safely handles quotes, backslashes, booleans and Unicode.
  const literal = JSON.stringify(JSON.stringify(config))
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `# -*- coding: utf-8 -*-
"""字体排版实验室 — Pillow / OpenCV 混排复现
pip install Pillow "fonttools[woff]" numpy opencv-python
python font-layout.py --cjk "C:/Windows/Fonts/msyh.ttc" --latin "C:/Windows/Fonts/arial.ttf" --output result.png
加 --opencv 通过 RGB → BGR 转换后用 OpenCV 保存。
使用本次选定的两个原始字体；--cjk-index / --latin-index 可覆盖 TTC 字面索引。
运行时以 Pillow 的 textbbox(anchor="ls") / textlength 重新测量。
抗锯齿、hinting、shaping 与 SVG 预览可能不同；不要直接照搬预览边界框。
"""
import argparse
import io
import json
import math
import warnings
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, features
from fontTools.ttLib import TTFont

CONFIG = json.loads(${literal})

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cjk", required=True)
    parser.add_argument("--latin", required=True)
    parser.add_argument("--cjk-index", type=int, default=CONFIG["fonts"]["cjk"]["index"])
    parser.add_argument("--latin-index", type=int, default=CONFIG["fonts"]["latin"]["index"])
    parser.add_argument("--output", default="font-layout.png")
    parser.add_argument("--opencv", action="store_true")
    args = parser.parse_args()
    p = CONFIG["params"]
    fonts, metrics, refs = {}, {}, {}
    has_raqm = features.check_feature("raqm")
    if not has_raqm:
        warnings.warn("Pillow 未启用 libraqm：无法复现 OpenType 特性开关，使用 BASIC 布局。")
    feature_args = {"features": ["kern" if p["kerning"] else "-kern", "liga" if p["ligatures"] else "-liga", "clig" if p["ligatures"] else "-clig"]} if has_raqm else {}
    probe = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    for slot in ("cjk", "latin"):
        path = getattr(args, slot)
        index = getattr(args, slot + "_index")
        tt = TTFont(path, fontNumber=index)
        size = max(1, int(math.floor(p["fontSize"] * (p["latinScale"] if slot == "latin" else 1) + 0.5)))
        scale = size / tt["head"].unitsPerEm
        os2 = tt.get("OS/2")
        source = p["metricSource"]
        if source == "typo" and os2 is not None and hasattr(os2, "sTypoAscender"):
            a, d = os2.sTypoAscender, os2.sTypoDescender
        elif source == "win" and os2 is not None and hasattr(os2, "usWinAscent"):
            a, d = os2.usWinAscent, -os2.usWinDescent
        else:
            a, d = tt["hhea"].ascent, tt["hhea"].descent
        metrics[slot] = (a * scale, d * scale)
        cmap = tt.getBestCmap() or {}
        # Convert WOFF/WOFF2 and collection face into a standalone SFNT for FreeType.
        tt.flavor = None
        stream = io.BytesIO()
        tt.save(stream)
        tt.close()
        stream.seek(0)
        fonts[slot] = ImageFont.truetype(stream, size, layout_engine=ImageFont.Layout.RAQM if has_raqm else ImageFont.Layout.BASIC)
        ref = p[slot + "Reference"]
        valid = bool(ref.strip()) and all(ord(c) in cmap for c in ref)
        box = probe.textbbox((0, 0), ref, font=fonts[slot], anchor="ls", **feature_args) if valid else None
        refs[slot] = box if box and box[3] > box[1] else None

    shift = 0.0
    strategy = p["alignment"]
    ca, cd = metrics["cjk"]
    la, ld = metrics["latin"]
    if strategy == "ascender":
        shift = la - ca
    elif strategy == "metric-center":
        shift = (la + ld - ca - cd) / 2
    elif strategy in ("ink-top", "ink-center"):
        c, l = refs["cjk"], refs["latin"]
        if c is None or l is None:
            warnings.warn("参考字缺字或无轮廓，采用共用基线加手动偏移。")
        elif strategy == "ink-top":
            shift = c[1] - l[1]
        else:
            shift = (c[1] + c[3] - l[1] - l[3]) / 2
    shift += p["latinOffset"]

    placed = []
    x, previous_line, previous_slot = 0.0, -1, None
    left, right = 0.0, 0.0
    step = p["fontSize"] * p["lineHeight"]
    top, bottom = -ca, (len(p["text"].replace("\\r\\n", "\\n").replace("\\r", "\\n").split("\\n")) - 1) * step - cd
    for run in CONFIG["runs"]:
        slot, line, text = run["slot"], run["line"], run["text"]
        if line != previous_line:
            x = 0.0
        elif slot != previous_slot:
            x += p["scriptGap"]
        baseline = line * step + (shift if slot == "latin" else 0)
        box = probe.textbbox((x, baseline), text, font=fonts[slot], anchor="ls", **feature_args)
        advance = probe.textlength(text, font=fonts[slot], **feature_args)
        left, right = min(left, box[0]), max(right, box[2], x + advance)
        top, bottom = min(top, box[1], baseline - metrics[slot][0]), max(bottom, box[3], baseline - metrics[slot][1])
        placed.append({"text": text, "slot": slot, "x": x, "baseline": baseline, "bbox": box, "advance": advance})
        x += advance  # use advance width, never bbox width, to position the next run
        previous_line, previous_slot = line, slot
    origin_x, origin_y = 24 - left, 28 - top
    width, height = max(640, math.ceil(right - left + 48)), max(140, math.ceil(bottom - top + 56))
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    for run in placed:
        draw.text((origin_x + run["x"], origin_y + run["baseline"]), run["text"], font=fonts[run["slot"]], anchor="ls", fill="#0070f3" if run["slot"] == "latin" else "#171717", **feature_args)
    output = Path(args.output)
    if args.opencv:
        import cv2
        import numpy as np
        bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
        ok, encoded = cv2.imencode(output.suffix or ".png", bgr)
        if not ok:
            raise RuntimeError("OpenCV 编码失败")
        encoded.tofile(str(output))  # supports Unicode Windows paths
    else:
        image.save(output)
    print(json.dumps({"output": str(output), "latin_shift_px": shift, "canvas": [width, height], "origin": [origin_x, origin_y], "runs": placed}, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
`;
}
