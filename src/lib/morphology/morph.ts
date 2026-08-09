import { luminance } from "@/lib/visual/image-io";
import type { MorphologyParams, MorphShape } from "./params";
import { validateMorphologyParams } from "./params";

/** Build a flat boolean structuring element (row-major, size×size). */
export function buildKernel(size: number, shape: MorphShape): Uint8Array {
  const k = size | 0;
  const kernel = new Uint8Array(k * k);
  const r = (k - 1) / 2;
  const cx = r;
  const cy = r;

  for (let y = 0; y < k; y++) {
    for (let x = 0; x < k; x++) {
      let on = false;
      if (shape === "rect") {
        on = true;
      } else if (shape === "cross") {
        on = x === cx || y === cy;
      } else {
        // ellipse inscribed in the k×k box
        const dx = (x - cx) / Math.max(r, 0.5);
        const dy = (y - cy) / Math.max(r, 0.5);
        on = dx * dx + dy * dy <= 1.0001;
      }
      kernel[y * k + x] = on ? 1 : 0;
    }
  }
  // Ensure center is always on
  kernel[cy * k + cx] = 1;
  return kernel;
}

function toGray(img: ImageData): Uint8Array {
  const { width: w, height: h, data } = img;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = Math.round(luminance(data[i]!, data[i + 1]!, data[i + 2]!));
  }
  return gray;
}

function toBinary(gray: Uint8Array, threshold: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = gray[i]! > threshold ? 255 : 0;
  }
  return out;
}

function grayToImageData(gray: Uint8Array, w: number, h: number): ImageData {
  const out = new ImageData(w, h);
  const p = out.data;
  for (let j = 0, i = 0; j < gray.length; j++, i += 4) {
    const v = gray[j]!;
    p[i] = v;
    p[i + 1] = v;
    p[i + 2] = v;
    p[i + 3] = 255;
  }
  return out;
}

function erodeOnce(src: Uint8Array, w: number, h: number, kernel: Uint8Array, k: number): Uint8Array {
  const r = (k - 1) >> 1;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let minV = 255;
      for (let ky = 0; ky < k; ky++) {
        for (let kx = 0; kx < k; kx++) {
          if (!kernel[ky * k + kx]) continue;
          const xx = x + kx - r;
          const yy = y + ky - r;
          const v = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : src[yy * w + xx]!;
          if (v < minV) minV = v;
        }
      }
      out[y * w + x] = minV;
    }
  }
  return out;
}

function dilateOnce(src: Uint8Array, w: number, h: number, kernel: Uint8Array, k: number): Uint8Array {
  const r = (k - 1) >> 1;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let maxV = 0;
      for (let ky = 0; ky < k; ky++) {
        for (let kx = 0; kx < k; kx++) {
          if (!kernel[ky * k + kx]) continue;
          const xx = x + kx - r;
          const yy = y + ky - r;
          const v = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : src[yy * w + xx]!;
          if (v > maxV) maxV = v;
        }
      }
      out[y * w + x] = maxV;
    }
  }
  return out;
}

function repeat(
  src: Uint8Array,
  w: number,
  h: number,
  kernel: Uint8Array,
  k: number,
  iterations: number,
  fn: typeof erodeOnce,
): Uint8Array {
  let cur = src;
  for (let i = 0; i < iterations; i++) {
    cur = fn(cur, w, h, kernel, k);
  }
  return cur;
}

function subtractClamp(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = Math.max(0, Math.min(255, a[i]! - b[i]!));
  }
  return out;
}

/**
 * Apply OpenCV-style morphology on ImageData (grayscale or binary).
 * Not pixel-perfect OpenCV; correct enough for interactive debugging.
 */
export function runMorphology(img: ImageData, params: MorphologyParams): ImageData {
  const err = validateMorphologyParams(params);
  if (err) throw new Error(err);

  const { width: w, height: h } = img;
  const k = params.kernelSize;
  const kernel = buildKernel(k, params.shape);
  const iters = params.iterations;

  let src = toGray(img);
  if (params.binary) {
    src = toBinary(src, params.binaryThreshold);
  }

  const erodeN = () => repeat(src, w, h, kernel, k, iters, erodeOnce);
  const dilateN = () => repeat(src, w, h, kernel, k, iters, dilateOnce);

  let out: Uint8Array;
  switch (params.op) {
    case "erode":
      out = erodeN();
      break;
    case "dilate":
      out = dilateN();
      break;
    case "open": {
      const eroded = erodeN();
      out = repeat(eroded, w, h, kernel, k, iters, dilateOnce);
      break;
    }
    case "close": {
      const dilated = dilateN();
      out = repeat(dilated, w, h, kernel, k, iters, erodeOnce);
      break;
    }
    case "gradient": {
      const d = dilateN();
      const e = erodeN();
      out = subtractClamp(d, e);
      break;
    }
    case "tophat": {
      const eroded = erodeN();
      const opened = repeat(eroded, w, h, kernel, k, iters, dilateOnce);
      out = subtractClamp(src, opened);
      break;
    }
    case "blackhat": {
      const dilated = dilateN();
      const closed = repeat(dilated, w, h, kernel, k, iters, erodeOnce);
      out = subtractClamp(closed, src);
      break;
    }
    default:
      out = src;
  }

  return grayToImageData(out, w, h);
}
