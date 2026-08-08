export const PAPER_COLOR = { r: 250, g: 247, b: 236 } as const;

export function cloneImageData(src: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
}

function clamp8(v: number): number {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return (v + 0.5) | 0;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clampInt(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/** Rec.601 luminance desaturation. */
export function grayscale(img: ImageData): ImageData {
  const out = cloneImageData(img);
  const pix = out.data;
  for (let i = 0; i < pix.length; i += 4) {
    const y = clamp8(0.299 * pix[i]! + 0.587 * pix[i + 1]! + 0.114 * pix[i + 2]!);
    pix[i] = y;
    pix[i + 1] = y;
    pix[i + 2] = y;
  }
  return out;
}

/** Warm off-white paper tint + slight black lift. */
export function paperTone(img: ImageData, strength: number): ImageData {
  const s = Math.min(1, Math.max(0, strength));
  const out = cloneImageData(img);
  const pix = out.data;
  const sr = PAPER_COLOR.r / 255;
  const sg = PAPER_COLOR.g / 255;
  const sb = PAPER_COLOR.b / 255;
  const blackLift = 18;
  for (let i = 0; i < pix.length; i += 4) {
    const r = blackLift + pix[i]! * sr * (1 - blackLift / 255);
    const g = blackLift + pix[i + 1]! * sg * (1 - blackLift / 255);
    const b = blackLift + pix[i + 2]! * sb * (1 - blackLift / 255);
    pix[i] = clamp8(lerp(pix[i]!, r, s));
    pix[i + 1] = clamp8(lerp(pix[i + 1]!, g, s));
    pix[i + 2] = clamp8(lerp(pix[i + 2]!, b, s));
  }
  return out;
}

function gaussianKernel(sigma: number): Float64Array {
  const radius = Math.max(Math.ceil(sigma * 3), 1);
  const kernel = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= sum;
  return kernel;
}

function blurPass(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  w: number,
  h: number,
  kernel: Float64Array,
  radius: number,
  horizontal: boolean,
) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x;
        let sy = y;
        if (horizontal) sx = clampInt(x + k, 0, w - 1);
        else sy = clampInt(y + k, 0, h - 1);
        const idx = (sy * w + sx) * 4;
        const wt = kernel[k + radius]!;
        r += src[idx]! * wt;
        g += src[idx + 1]! * wt;
        b += src[idx + 2]! * wt;
      }
      const idx = (y * w + x) * 4;
      dst[idx] = clamp8(r);
      dst[idx + 1] = clamp8(g);
      dst[idx + 2] = clamp8(b);
      dst[idx + 3] = 255;
    }
  }
}

export function gaussianBlur(img: ImageData, sigma: number): ImageData {
  if (sigma <= 0) return cloneImageData(img);
  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length / 2) | 0;
  const { width: w, height: h } = img;
  const tmp = new Uint8ClampedArray(img.data.length);
  const outPix = new Uint8ClampedArray(img.data.length);
  blurPass(img.data, tmp, w, h, kernel, radius, true);
  blurPass(tmp, outPix, w, h, kernel, radius, false);
  return new ImageData(outPix, w, h);
}

export function noise(img: ImageData, amount: number, nextNorm: () => number): ImageData {
  const a = Math.min(1, Math.max(0, amount));
  const out = cloneImageData(img);
  const pix = out.data;
  const stddev = a * 40;
  for (let i = 0; i < pix.length; i += 4) {
    const n = nextNorm() * stddev;
    pix[i] = clamp8(pix[i]! + n);
    pix[i + 1] = clamp8(pix[i + 1]! + n);
    pix[i + 2] = clamp8(pix[i + 2]! + n);
  }
  return out;
}

export function edgeShadow(img: ImageData, strength: number): ImageData {
  const s = Math.min(1, Math.max(0, strength));
  const out = cloneImageData(img);
  const { width: w, height: h } = out;
  let band = Math.min(w, h) * 0.12;
  if (band < 1) band = 1;
  const pix = out.data;
  for (let y = 0; y < h; y++) {
    const dy = Math.min(y, h - 1 - y);
    for (let x = 0; x < w; x++) {
      const dx = Math.min(x, w - 1 - x);
      const d = Math.min(dx, dy);
      if (d >= band) continue;
      const f = 1 - s * (1 - d / band);
      const idx = (y * w + x) * 4;
      pix[idx] = clamp8(pix[idx]! * f);
      pix[idx + 1] = clamp8(pix[idx + 1]! * f);
      pix[idx + 2] = clamp8(pix[idx + 2]! * f);
    }
  }
  return out;
}

function bilinearSample(img: ImageData, sx: number, sy: number): [number, number, number] {
  const w = img.width;
  const h = img.height;
  const pix = img.data;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const x1 = x0 + 1;
  const y1 = y0 + 1;

  const at = (x: number, y: number, ch: number): number => {
    if (x < 0 || x >= w || y < 0 || y >= h) {
      if (ch === 0) return PAPER_COLOR.r;
      if (ch === 1) return PAPER_COLOR.g;
      return PAPER_COLOR.b;
    }
    return pix[(y * w + x) * 4 + ch]!;
  };

  const sample = (ch: number): number => {
    const top = at(x0, y0, ch) * (1 - fx) + at(x1, y0, ch) * fx;
    const bot = at(x0, y1, ch) * (1 - fx) + at(x1, y1, ch) * fx;
    return clamp8(top * (1 - fy) + bot * fy);
  };
  return [sample(0), sample(1), sample(2)];
}

/** Rotate within ±maxDeg; fill exposed corners with paper color. */
export function skew(img: ImageData, maxDeg: number, nextFloat: () => number): ImageData {
  if (maxDeg <= 0) return cloneImageData(img);
  const angle = (nextFloat() * 2 - 1) * maxDeg * (Math.PI / 180);
  if (angle === 0) return cloneImageData(img);

  const w = img.width;
  const h = img.height;
  const out = new ImageData(w, h);
  const cx = w / 2;
  const cy = h / 2;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const pix = out.data;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ox = x - cx;
      const oy = y - cy;
      const sx = cos * ox + sin * oy + cx;
      const sy = -sin * ox + cos * oy + cy;
      const [r, g, b] = bilinearSample(img, sx, sy);
      const idx = (y * w + x) * 4;
      pix[idx] = r;
      pix[idx + 1] = g;
      pix[idx + 2] = b;
      pix[idx + 3] = 255;
    }
  }
  return out;
}
