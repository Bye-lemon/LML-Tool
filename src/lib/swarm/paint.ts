import {
  clamp,
  colorToCss,
  layoutTextLines,
  type SwarmBoxLayer,
  type SwarmClip,
  type SwarmColor,
  type SwarmCorners,
  type SwarmLineLayer,
  type SwarmLayer,
  type SwarmMediaLayer,
  type SwarmRect,
  type SwarmTextLayer,
} from "./blueprint";

export interface SwarmPalette {
  background: string;
  placeholder: string;
  placeholderFill: string;
  badge: string;
  badgeText: string;
  caret: string;
  mono: string;
}

export function createPalette(theme: "light" | "dark"): SwarmPalette {
  return theme === "dark"
    ? {
        background: "#272727",
        placeholder: "rgba(255, 255, 255, 0.62)",
        placeholderFill: "rgba(255, 255, 255, 0.06)",
        badge: "rgba(20, 20, 20, 0.9)",
        badgeText: "#f5f5f5",
        caret: "#60cdff",
        mono: '"Cascadia Mono", Consolas, monospace',
      }
    : {
        background: "#f9f9f9",
        placeholder: "rgba(0, 0, 0, 0.55)",
        placeholderFill: "rgba(0, 0, 0, 0.04)",
        badge: "rgba(32, 32, 32, 0.9)",
        badgeText: "#ffffff",
        caret: "#005fb8",
        mono: '"Cascadia Mono", Consolas, monospace',
      };
}

export function roundedRectPath(ctx: CanvasRenderingContext2D, rect: SwarmRect, radius: SwarmCorners | number): void {
  const corners: SwarmCorners = typeof radius === "number" ? [radius, radius, radius, radius] : radius;
  const limit = Math.max(0, Math.min(rect.w, rect.h) / 2);
  const [tl, tr, br, bl] = corners.map((value) => clamp(value, 0, limit)) as SwarmCorners;
  const x = rect.x;
  const y = rect.y;
  const right = rect.x + rect.w;
  const bottom = rect.y + rect.h;
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(right - tr, y);
  ctx.arcTo(right, y, right, y + tr, tr);
  ctx.lineTo(right, bottom - br);
  ctx.arcTo(right, bottom, right - br, bottom, br);
  ctx.lineTo(x + bl, bottom);
  ctx.arcTo(x, bottom, x, bottom - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

export function applyClip(ctx: CanvasRenderingContext2D, clip: SwarmClip | null): void {
  if (!clip) return;
  const rect = clip.rect;
  if (rect.w <= 0 || rect.h <= 0) return;
  roundedRectPath(ctx, rect, clip.radius);
  ctx.clip();
}

function applyLayerRotation(ctx: CanvasRenderingContext2D, layer: SwarmLayer): void {
  const normalized = ((layer.rotation % 360) + 360) % 360;
  const square = Math.abs(layer.rect.w - layer.rect.h) <= 2;
  const angle = normalized === 180 ? 180 : (normalized === 90 || normalized === 270) && square ? normalized : 0;
  if (!angle) return;
  const centerX = layer.rect.x + layer.rect.w / 2;
  const centerY = layer.rect.y + layer.rect.h / 2;
  ctx.translate(centerX, centerY);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.translate(-centerX, -centerY);
}

function shadowFor(ctx: CanvasRenderingContext2D, layer: SwarmBoxLayer): boolean {
  if (!layer.shadow || !layer.fill) return false;
  ctx.shadowColor = colorToCss(layer.shadow.color);
  ctx.shadowBlur = layer.shadow.blur;
  ctx.shadowOffsetX = layer.shadow.offsetX;
  ctx.shadowOffsetY = layer.shadow.offsetY;
  return true;
}

function fillStyleFor(ctx: CanvasRenderingContext2D, layer: SwarmBoxLayer): string | CanvasGradient | null {
  if (layer.gradient && layer.gradient.stops.length > 1) {
    const radians = (layer.gradient.angle * Math.PI) / 180;
    const dx = Math.sin(radians);
    const dy = -Math.cos(radians);
    const length = Math.abs(layer.rect.w * dx) + Math.abs(layer.rect.h * dy);
    const cx = layer.rect.x + layer.rect.w / 2;
    const cy = layer.rect.y + layer.rect.h / 2;
    const gradient = ctx.createLinearGradient(
      cx - (dx * length) / 2,
      cy - (dy * length) / 2,
      cx + (dx * length) / 2,
      cy + (dy * length) / 2,
    );
    for (const stop of layer.gradient.stops) gradient.addColorStop(clamp(stop.at, 0, 1), colorToCss(stop.color));
    return gradient;
  }
  return layer.fill ? colorToCss(layer.fill) : null;
}

function sourceSize(source: CanvasImageSource): { w: number; h: number } {
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) {
    return { w: source.naturalWidth || source.width, h: source.naturalHeight || source.height };
  }
  if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) {
    return { w: source.videoWidth, h: source.videoHeight };
  }
  if (typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) {
    return { w: source.width, h: source.height };
  }
  const sized = source as { width?: number; height?: number };
  return { w: sized.width ?? 0, h: sized.height ?? 0 };
}

function drawImageFit(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  rect: SwarmRect,
  fit: "fill" | "cover" | "contain",
): void {
  const size = sourceSize(source);
  if (size.w <= 0 || size.h <= 0) return;
  if (fit === "fill") {
    ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h);
    return;
  }
  const scale =
    fit === "cover" ? Math.max(rect.w / size.w, rect.h / size.h) : Math.min(rect.w / size.w, rect.h / size.h);
  const width = size.w * scale;
  const height = size.h * scale;
  ctx.drawImage(source, rect.x + (rect.w - width) / 2, rect.y + (rect.h - height) / 2, width, height);
}

function paintBorder(ctx: CanvasRenderingContext2D, layer: SwarmBoxLayer, color: SwarmColor): void {
  const border = layer.border;
  if (!border) return;
  const sides = border.sides;
  const uniform = sides.every((value) => Math.abs(value - sides[0]) < 0.2) && sides[0] > 0;
  ctx.strokeStyle = colorToCss(color);
  if (uniform) {
    const width = Math.max(0.6, sides[0]);
    const inset = width / 2;
    const rect = {
      x: layer.rect.x + inset,
      y: layer.rect.y + inset,
      w: Math.max(1, layer.rect.w - width),
      h: Math.max(1, layer.rect.h - width),
    };
    const radius = layer.radius.map((value) => Math.max(0, value - inset)) as SwarmCorners;
    roundedRectPath(ctx, rect, radius);
    ctx.lineWidth = width;
    ctx.stroke();
    return;
  }
  const drawSide = (width: number, x1: number, y1: number, x2: number, y2: number) => {
    if (width <= 0) return;
    ctx.lineWidth = Math.max(0.6, width);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const rect = layer.rect;
  drawSide(sides[0], rect.x, rect.y + sides[0] / 2, rect.x + rect.w, rect.y + sides[0] / 2);
  drawSide(sides[1], rect.x + rect.w - sides[1] / 2, rect.y, rect.x + rect.w - sides[1] / 2, rect.y + rect.h);
  drawSide(sides[2], rect.x, rect.y + rect.h - sides[2] / 2, rect.x + rect.w, rect.y + rect.h - sides[2] / 2);
  drawSide(sides[3], rect.x + sides[3] / 2, rect.y, rect.x + sides[3] / 2, rect.y + rect.h);
}

export function paintBox(ctx: CanvasRenderingContext2D, layer: SwarmBoxLayer, alphaScale = 1): void {
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  ctx.globalAlpha = clamp(layer.alpha * alphaScale, 0, 1);
  const fill = fillStyleFor(ctx, layer);
  if (fill) {
    roundedRectPath(ctx, layer.rect, layer.radius);
    shadowFor(ctx, layer);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }
  if (layer.image) {
    ctx.save();
    roundedRectPath(ctx, layer.rect, layer.radius);
    ctx.clip();
    drawImageFit(ctx, layer.image, layer.rect, layer.imageFit);
    ctx.restore();
  }
  if (layer.border) paintBorder(ctx, layer, layer.border.color);
  paintInsets(ctx, layer);
  ctx.restore();
}

function paintInsets(ctx: CanvasRenderingContext2D, layer: SwarmBoxLayer): void {
  if (layer.insets.length === 0) return;
  const rect = layer.rect;
  ctx.save();
  roundedRectPath(ctx, rect, layer.radius);
  ctx.clip();
  for (const inset of layer.insets) {
    ctx.fillStyle = colorToCss(inset.color);
    if (inset.spread >= 0.5) {
      const half = inset.spread / 2;
      const inner = {
        x: rect.x + half,
        y: rect.y + half,
        w: Math.max(1, rect.w - inset.spread),
        h: Math.max(1, rect.h - inset.spread),
      };
      const radius = layer.radius.map((value) => Math.max(0, value - half)) as SwarmCorners;
      roundedRectPath(ctx, inner, radius);
      ctx.strokeStyle = colorToCss(inset.color);
      ctx.lineWidth = inset.spread;
      ctx.stroke();
      continue;
    }
    if (Math.abs(inset.offsetY) >= 0.5 && Math.abs(inset.offsetX) < 0.5) {
      const thickness = Math.abs(inset.offsetY);
      const y = inset.offsetY > 0 ? rect.y : rect.y + rect.h - thickness;
      ctx.fillRect(rect.x, y, rect.w, thickness);
    } else if (Math.abs(inset.offsetX) >= 0.5 && Math.abs(inset.offsetY) < 0.5) {
      const thickness = Math.abs(inset.offsetX);
      const x = inset.offsetX > 0 ? rect.x : rect.x + rect.w - thickness;
      ctx.fillRect(x, rect.y, thickness, rect.h);
    }
  }
  ctx.restore();
}

export function paintBoxPlaceholder(
  ctx: CanvasRenderingContext2D,
  layer: SwarmBoxLayer,
  progress: number,
  palette: SwarmPalette,
): void {
  const rect = {
    x: layer.rect.x,
    y: layer.rect.y,
    w: Math.max(1, layer.rect.w * clamp(progress, 0.02, 1)),
    h: Math.max(1, layer.rect.h * clamp(progress, 0.02, 1)),
  };
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  roundedRectPath(ctx, rect, layer.radius);
  ctx.fillStyle = palette.placeholderFill;
  ctx.fill();
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.placeholder;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

export function drawMeasureBadge(
  ctx: CanvasRenderingContext2D,
  rect: SwarmRect,
  palette: SwarmPalette,
  alpha = 1,
): void {
  if (alpha <= 0.02) return;
  const label = Math.round(rect.w) + " × " + Math.round(rect.h);
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.font = "500 11px " + palette.mono;
  const width = ctx.measureText(label).width + 10;
  const height = 18;
  const x = rect.x + rect.w + 8;
  const y = rect.y + rect.h + 10;
  roundedRectPath(ctx, { x, y, w: width, h: height }, 4);
  ctx.fillStyle = palette.badge;
  ctx.fill();
  ctx.fillStyle = palette.badgeText;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + 5, y + height / 2 + 0.5);
  ctx.restore();
}

function textFontSize(layer: SwarmTextLayer): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(layer.font);
  return match ? parseFloat(match[1]) : 14;
}

function textLines(ctx: CanvasRenderingContext2D, layer: SwarmTextLayer): string[] {
  if (layer.glyph) return [layer.text];
  const font = ctx.font;
  const spacing = (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing;
  ctx.font = layer.font;
  if (spacing !== undefined) {
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = layer.letterSpacing + "px";
  }
  const widths = layer.lines.map((line) => line.w + 2);
  const measure = (text: string) => ctx.measureText(text).width;
  const lines = layoutTextLines(layer.text, widths, measure);
  ctx.font = font;
  if (spacing !== undefined) {
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = spacing;
  }
  return lines;
}

function lineBaseline(ctx: CanvasRenderingContext2D, line: SwarmRect, text: string, fontSize: number): number {
  const metrics = ctx.measureText(text || "M");
  const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.8;
  const descent = metrics.actualBoundingBoxDescent || fontSize * 0.2;
  return line.y + (line.h - (ascent + descent)) / 2 + ascent;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  layer: SwarmTextLayer,
  visibleChars: number,
  alphaScale: number,
): void {
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  ctx.globalAlpha = clamp(layer.alpha * alphaScale, 0, 1);
  ctx.font = layer.font;
  const spacingTarget = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if (spacingTarget.letterSpacing !== undefined) spacingTarget.letterSpacing = layer.letterSpacing + "px";
  ctx.fillStyle = colorToCss(layer.color);
  ctx.textBaseline = layer.baseline;
  const fontSize = textFontSize(layer);
  if (layer.glyph) {
    const line = layer.lines[0];
    if (!line) {
      ctx.restore();
      return;
    }
    ctx.textAlign = "center";
    ctx.fillText(layer.text, line.x + line.w / 2, line.y + line.h / 2 + fontSize * 0.02);
    ctx.restore();
    return;
  }
  const lines = textLines(ctx, layer);
  let remaining = visibleChars;
  for (let index = 0; index < lines.length; index += 1) {
    const lineRect = layer.lines[index];
    if (!lineRect) break;
    let text = lines[index];
    if (remaining < text.length) text = text.slice(0, Math.max(0, remaining));
    remaining -= lines[index].length;
    if (!text) continue;
    ctx.textAlign = layer.align;
    const x =
      layer.align === "center"
        ? lineRect.x + lineRect.w / 2
        : layer.align === "right"
          ? lineRect.x + lineRect.w
          : lineRect.x;
    const baseline =
      layer.baseline === "middle" ? lineRect.y + lineRect.h / 2 : lineBaseline(ctx, lineRect, text, fontSize);
    ctx.fillText(text, x, baseline);
    if (layer.underline && remaining <= 0 && index === lines.length - 1) {
      const width = ctx.measureText(text).width;
      const underlineY = baseline + fontSize * 0.14;
      ctx.strokeStyle = colorToCss(layer.underline);
      ctx.lineWidth = Math.max(0.75, fontSize / 18);
      ctx.beginPath();
      const startX = layer.align === "center" ? x - width / 2 : layer.align === "right" ? x - width : x;
      ctx.moveTo(startX, underlineY);
      ctx.lineTo(startX + width, underlineY);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function paintText(ctx: CanvasRenderingContext2D, layer: SwarmTextLayer, alphaScale = 1): void {
  const total = layer.glyph ? 1 : layer.text.length;
  drawText(ctx, layer, total, alphaScale);
}

export function paintTextPlaceholder(
  ctx: CanvasRenderingContext2D,
  layer: SwarmTextLayer,
  progress: number,
  palette: SwarmPalette,
): void {
  const rect = {
    x: layer.rect.x,
    y: layer.rect.y,
    w: Math.max(1, layer.rect.w * clamp(progress, 0.03, 1)),
    h: Math.max(1, layer.rect.h * clamp(progress, 0.03, 1)),
  };
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.placeholder;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.setLineDash([]);
  ctx.restore();
}

export function paintTextProgress(
  ctx: CanvasRenderingContext2D,
  layer: SwarmTextLayer,
  typedChars: number,
  caretVisible: boolean,
  palette: SwarmPalette,
): void {
  drawText(ctx, layer, typedChars, 1);
  if (!caretVisible || layer.glyph) return;
  const lines = textLines(ctx, layer);
  let remaining = typedChars;
  let lineIndex = 0;
  for (; lineIndex < lines.length; lineIndex += 1) {
    if (remaining <= lines[lineIndex].length) break;
    remaining -= lines[lineIndex].length;
  }
  const lineRect = layer.lines[Math.min(lineIndex, layer.lines.length - 1)];
  if (!lineRect) return;
  const prefix = lines[lineIndex]?.slice(0, Math.max(0, remaining)) ?? "";
  const fontSize = textFontSize(layer);
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  ctx.font = layer.font;
  const spacingTarget = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if (spacingTarget.letterSpacing !== undefined) spacingTarget.letterSpacing = layer.letterSpacing + "px";
  const offset = ctx.measureText(prefix).width;
  const x =
    layer.align === "center"
      ? lineRect.x + lineRect.w / 2
      : layer.align === "right"
        ? lineRect.x + lineRect.w
        : lineRect.x;
  ctx.fillStyle = palette.caret;
  ctx.fillRect(x + offset + 1, lineRect.y + lineRect.h * 0.16, 1.5, lineRect.h * 0.68 || fontSize);
  ctx.restore();
}

export function paintMedia(
  ctx: CanvasRenderingContext2D,
  layer: SwarmMediaLayer,
  reveal: number,
  alphaScale = 1,
): void {
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  ctx.globalAlpha = clamp(layer.alpha * alphaScale, 0, 1);
  const rect = layer.rect;
  roundedRectPath(ctx, rect, layer.radius);
  if (layer.source) {
    ctx.save();
    roundedRectPath(ctx, rect, layer.radius);
    ctx.clip();
    if (reveal < 1) {
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.w, rect.h * clamp(reveal, 0, 1));
      ctx.clip();
    }
    drawImageFit(ctx, layer.source, rect, layer.fit);
    ctx.restore();
  } else {
    ctx.fillStyle = "rgba(128, 128, 128, 0.16)";
    ctx.fill();
    ctx.strokeStyle = "rgba(128, 128, 128, 0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(128, 128, 128, 0.55)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "12px " + '"Segoe UI Variable Text", "Segoe UI", sans-serif';
    if (rect.w > 44 && rect.h > 26) ctx.fillText("图像", rect.x + rect.w / 2, rect.y + rect.h / 2);
  }
  ctx.restore();
}

export function paintMediaPlaceholder(
  ctx: CanvasRenderingContext2D,
  layer: SwarmMediaLayer,
  progress: number,
  palette: SwarmPalette,
): void {
  const rect = {
    x: layer.rect.x,
    y: layer.rect.y,
    w: Math.max(1, layer.rect.w * clamp(progress, 0.03, 1)),
    h: Math.max(1, layer.rect.h * clamp(progress, 0.03, 1)),
  };
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  roundedRectPath(ctx, rect, layer.radius);
  ctx.fillStyle = palette.placeholderFill;
  ctx.fill();
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.placeholder;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

export function paintLine(ctx: CanvasRenderingContext2D, layer: SwarmLineLayer, progress = 1): void {
  const horizontal = layer.rect.w >= layer.rect.h;
  const thickness = Math.max(1, layer.thickness);
  ctx.save();
  applyClip(ctx, layer.clip);
  applyLayerRotation(ctx, layer);
  ctx.globalAlpha = clamp(layer.alpha, 0, 1);
  ctx.strokeStyle = colorToCss(layer.color);
  ctx.lineWidth = thickness;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (horizontal) {
    const y = layer.rect.y + layer.rect.h / 2;
    ctx.moveTo(layer.rect.x, y);
    ctx.lineTo(layer.rect.x + layer.rect.w * clamp(progress, 0, 1), y);
  } else {
    const x = layer.rect.x + layer.rect.w / 2;
    ctx.moveTo(x, layer.rect.y);
    ctx.lineTo(x, layer.rect.y + layer.rect.h * clamp(progress, 0, 1));
  }
  ctx.stroke();
  ctx.restore();
}

export interface SwarmCursorShape {
  x: number;
  y: number;
  color: string;
  label: string;
  labelAlpha: number;
  pressed: number;
}

export function paintCursor(ctx: CanvasRenderingContext2D, cursor: SwarmCursorShape): void {
  const { x, y } = cursor;
  if (cursor.pressed > 0.01) {
    ctx.save();
    ctx.globalAlpha = cursor.pressed * 0.35;
    ctx.beginPath();
    ctx.arc(x + 2, y + 2, 7 + (1 - cursor.pressed) * 10, 0, Math.PI * 2);
    ctx.fillStyle = cursor.color;
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + 16.5);
  ctx.lineTo(x + 4.3, y + 12.5);
  ctx.lineTo(x + 7.2, y + 18.8);
  ctx.lineTo(x + 9.9, y + 17.5);
  ctx.lineTo(x + 7, y + 11.4);
  ctx.lineTo(x + 12.6, y + 11.1);
  ctx.closePath();
  ctx.fillStyle = cursor.color;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
  ctx.stroke();
  ctx.restore();

  if (cursor.labelAlpha > 0.02) {
    ctx.save();
    ctx.globalAlpha = clamp(cursor.labelAlpha, 0, 1);
    ctx.font = '600 10.5px "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif';
    const width = ctx.measureText(cursor.label).width + 11;
    const height = 17;
    const lx = x + 13;
    const ly = y + 17;
    roundedRectPath(ctx, { x: lx, y: ly, w: width, h: height }, 5);
    ctx.fillStyle = cursor.color;
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(cursor.label, lx + 5.5, ly + height / 2 + 0.5);
    ctx.restore();
  }
}
