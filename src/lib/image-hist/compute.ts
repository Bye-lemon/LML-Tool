import { isLikelyGrayscale, luminance } from "@/lib/visual/image-io";
import { canvasThemeColor } from "@/lib/canvas-theme";

export interface ChannelHist {
  bins: Uint32Array;
  total: number;
}

export interface ImageHistograms {
  r: ChannelHist;
  g: ChannelHist;
  b: ChannelHist;
  gray: ChannelHist;
  grayscaleOnly: boolean;
}

function emptyHist(): ChannelHist {
  return { bins: new Uint32Array(256), total: 0 };
}

export function computeImageHistograms(img: ImageData): ImageHistograms {
  const r = emptyHist();
  const g = emptyHist();
  const b = emptyHist();
  const gray = emptyHist();
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const rv = data[i]!;
    const gv = data[i + 1]!;
    const bv = data[i + 2]!;
    r.bins[rv]!++;
    g.bins[gv]!++;
    b.bins[bv]!++;
    gray.bins[luminance(rv, gv, bv)]!++;
    r.total++;
    g.total++;
    b.total++;
    gray.total++;
  }
  return { r, g, b, gray, grayscaleOnly: isLikelyGrayscale(img) };
}

export function drawHistogram(canvas: HTMLCanvasElement, hist: ChannelHist, color: string, title: string) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = canvasThemeColor(canvas, "--muted");
  ctx.fillRect(0, 0, w, h);

  let max = 1;
  for (let i = 0; i < 256; i++) max = Math.max(max, hist.bins[i]!);

  const padTop = 22;
  const padBottom = 8;
  const padX = 8;
  const plotH = h - padTop - padBottom;
  const plotW = w - padX * 2;

  ctx.fillStyle = canvasThemeColor(canvas, "--muted-foreground");
  ctx.font = "12px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(title, padX, 14);

  ctx.beginPath();
  for (let i = 0; i < 256; i++) {
    const x = padX + (i / 255) * plotW;
    const y = padTop + plotH - (hist.bins[i]! / max) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  const lastX = padX + plotW;
  ctx.lineTo(lastX, padTop + plotH);
  ctx.lineTo(padX, padTop + plotH);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.3;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.25;
  ctx.stroke();
}
