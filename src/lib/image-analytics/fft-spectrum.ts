import { luminance } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/** In-place radix-2 FFT on separate real/imag arrays (length power of 2). */
function fftRadix2(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j]!;
        const uIm = im[i + j]!;
        const vRe = re[i + j + len / 2]! * wRe - im[i + j + len / 2]! * wIm;
        const vIm = re[i + j + len / 2]! * wIm + im[i + j + len / 2]! * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nWRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n;
      im[i]! /= n;
    }
  }
}

function fft2D(re: Float64Array, im: Float64Array, w: number, h: number): void {
  const rowRe = new Float64Array(w);
  const rowIm = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      rowRe[x] = re[off + x]!;
      rowIm[x] = im[off + x]!;
    }
    fftRadix2(rowRe, rowIm, false);
    for (let x = 0; x < w; x++) {
      re[off + x] = rowRe[x]!;
      im[off + x] = rowIm[x]!;
    }
  }
  const colRe = new Float64Array(h);
  const colIm = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      colRe[y] = re[y * w + x]!;
      colIm[y] = im[y * w + x]!;
    }
    fftRadix2(colRe, colIm, false);
    for (let y = 0; y < h; y++) {
      re[y * w + x] = colRe[y]!;
      im[y * w + x] = colIm[y]!;
    }
  }
}

/**
 * Log-scaled, fftshifted magnitude spectrum as grayscale ImageData.
 * For visual inspection (blur / periodic texture); not a scientific FFT tool.
 */
export function computeMagnitudeSpectrumImage(img: ImageData, maxSide = 256): ImageData {
  const { image: small } = downsampleForPreview(img, maxSide);
  const side = nextPow2(Math.max(small.width, small.height));
  const re = new Float64Array(side * side);
  const im = new Float64Array(side * side);
  const d = small.data;
  for (let y = 0; y < small.height; y++) {
    for (let x = 0; x < small.width; x++) {
      const i = (y * small.width + x) * 4;
      re[y * side + x] = luminance(d[i]!, d[i + 1]!, d[i + 2]!);
    }
  }
  fft2D(re, im, side, side);

  let maxLog = 1e-12;
  const mag = new Float64Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const sx = (x + (side >> 1)) % side;
      const sy = (y + (side >> 1)) % side;
      const i = sy * side + sx;
      const m = Math.hypot(re[i]!, im[i]!);
      const v = Math.log1p(m);
      mag[y * side + x] = v;
      if (v > maxLog) maxLog = v;
    }
  }

  const out = new ImageData(side, side);
  for (let i = 0; i < mag.length; i++) {
    const g = Math.round((mag[i]! / maxLog) * 255);
    const o = i * 4;
    out.data[o] = g;
    out.data[o + 1] = g;
    out.data[o + 2] = g;
    out.data[o + 3] = 255;
  }
  return out;
}
