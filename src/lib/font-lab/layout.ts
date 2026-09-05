import type { Alignment, Bounds, FontMetrics, FontSlot, LabParams, LayoutRow, ShapedRun } from "./types";

export function validateParams(p: LabParams): void {
  const ranges: [number, number, number, string][] = [
    [p.fontSize, 8, 160, "字号"],
    [p.latinScale, 0.5, 2, "西文比例"],
    [p.latinOffset, -100, 100, "垂直偏移"],
    [p.lineHeight, 0.5, 3, "行距"],
    [p.scriptGap, 0, 40, "混排间距"],
  ];
  for (const [value, min, max, label] of ranges) {
    if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label}须在 ${min}–${max} 之间`);
  }
  if (Array.from(p.text).length > 1000 || p.text.split("\n").length > 12)
    throw new Error("预览最多 1000 个码点、12 行");
  for (const ref of [p.cjkReference, p.latinReference]) {
    if (Array.from(ref).length > 24 || /[\r\n\t]/u.test(ref)) throw new Error("参考字最多 24 个码点，且须为单行");
  }
  if (
    Array.from(p.text).some((char) => {
      const cp = char.codePointAt(0)!;
      return (cp < 32 && ![9, 10, 13].includes(cp)) || cp === 127;
    })
  )
    throw new Error("请移除不可绘制的控制字符");
}

export function isCjk(text: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef]/u.test(
    text,
  );
}

/** Keep combining marks and variation selectors with their base character. */
export function splitRuns(text: string, punctuation: FontSlot): { text: string; slot: FontSlot; line: number }[] {
  const result: { text: string; slot: FontSlot; line: number }[] = [];
  const segmenter = new Intl.Segmenter("zh", { granularity: "grapheme" });
  text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .split("\n")
    .forEach((line, lineIndex) => {
      for (const { segment } of segmenter.segment(line)) {
        const slot = isCjk(segment) ? "cjk" : /^\p{Punctuation}+$/u.test(segment) ? punctuation : "latin";
        result.push({ text: segment, slot, line: lineIndex });
      }
    });
  return result;
}

/** Positive shift moves Latin down on a canvas with y increasing downwards. */
export function alignmentShift(
  strategy: Alignment,
  cjk: FontMetrics,
  latin: FontMetrics,
  cjkInk: Bounds | null,
  latinInk: Bounds | null,
): number {
  switch (strategy) {
    case "baseline":
      return 0;
    case "ascender":
      return latin.ascent - cjk.ascent;
    case "metric-center":
      return (latin.ascent + latin.descent - cjk.ascent - cjk.descent) / 2;
    case "ink-top":
    case "ink-center":
      if (!cjkInk || !latinInk) throw new Error("参考字无可见轮廓，无法按字面对齐；请选择有字形的参考字或共用基线");
      return strategy === "ink-top"
        ? latinInk.maxY - cjkInk.maxY
        : (latinInk.maxY + latinInk.minY - cjkInk.maxY - cjkInk.minY) / 2;
  }
}

export function scaleBounds(b: Bounds | null, scale: number): Bounds | null {
  return b && { minX: b.minX * scale, minY: b.minY * scale, maxX: b.maxX * scale, maxY: b.maxY * scale };
}

export function positionRuns(
  runs: ShapedRun[],
  params: LabParams,
  metrics: Record<FontSlot, FontMetrics>,
  upem: Record<FontSlot, number>,
  shift: number,
): LayoutRow {
  const lineStep = params.fontSize * params.lineHeight;
  const lineCount = params.text.replace(/\r\n?/g, "\n").split("\n").length;
  let penX = 0,
    previousLine = -1;
  let minX = 0,
    maxX = 0;
  let top = -metrics.cjk.ascent,
    bottom = (lineCount - 1) * lineStep - metrics.cjk.descent;
  const lineInk = new Map<number, { top: number; bottom: number }>();
  const positioned = runs.map((run, index) => {
    if (run.line !== previousLine) penX = 0;
    else if (index > 0 && runs[index - 1].slot !== run.slot) penX += params.scriptGap;
    previousLine = run.line;
    const size = params.fontSize * (run.slot === "latin" ? params.latinScale : 1);
    const scale = size / upem[run.slot];
    const baseline = run.line * lineStep + (run.slot === "latin" ? shift : 0);
    const x = penX;
    penX += run.advance * scale;
    const ink = scaleBounds(run.bounds, scale);
    minX = Math.min(minX, x + (ink?.minX ?? 0));
    maxX = Math.max(maxX, penX, x + (ink?.maxX ?? 0));
    top = Math.min(top, baseline - metrics[run.slot].ascent, baseline - (ink?.maxY ?? 0));
    bottom = Math.max(bottom, baseline - metrics[run.slot].descent, baseline - (ink?.minY ?? 0));
    if (ink) {
      const prev = lineInk.get(run.line);
      lineInk.set(run.line, {
        top: Math.min(prev?.top ?? Infinity, baseline - ink.maxY),
        bottom: Math.max(prev?.bottom ?? -Infinity, baseline - ink.minY),
      });
    }
    return { ...run, x, baseline, size, scale, ascent: metrics[run.slot].ascent, descent: metrics[run.slot].descent };
  });
  const originX = 24 - minX;
  const firstBaseline = 28 - top;
  const lines = [...lineInk.values()];
  return {
    runs: positioned.map((run) => ({ ...run, x: run.x + originX, baseline: run.baseline + firstBaseline })),
    width: Math.max(640, Math.ceil(maxX - minX + 48)),
    height: Math.max(140, Math.ceil(bottom - top + 56)),
    originX,
    firstBaseline,
    lineStep,
    lineCount,
    latinShift: shift,
    inkOverlap: lines.some((line, i) => i > 0 && line.top < lines[i - 1].bottom),
  };
}
