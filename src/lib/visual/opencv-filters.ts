import type { Mat } from "@techstark/opencv-js";
import type { BlurOp, CannyOp, FilterOp } from "@/lib/cv-bench/ops";
import { convertColor, preserveAlpha } from "./opencv-mat";
import type { OpenCvResources, OpenCvRuntime } from "./opencv-runtime";

function copy(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat): Mat {
  const output = resources.own(new cv.Mat());
  // Embind's clone() duplicates a JS handle in this build, so copy pixels explicitly.
  source.copyTo(output);
  return output;
}

/** Match the toolbox's edge extension while using OpenCV's native filter kernels. */
function gaussian(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, radius: number): Mat {
  const output = resources.own(new cv.Mat());
  const kernel = radius * 2 + 1;
  cv.GaussianBlur(source, output, new cv.Size(kernel, kernel), 0, 0, cv.BORDER_REPLICATE);
  return output;
}

function unsharp(cv: OpenCvRuntime, resources: OpenCvResources, rgb: Mat, op: FilterOp): Mat {
  const blurred = gaussian(cv, resources, rgb, op.radius);
  const sharpened = resources.own(new cv.Mat());
  // Saturate only after combining the signed difference: dark halos must not turn bright.
  cv.addWeighted(rgb, 1 + op.amount, blurred, -op.amount, 0, sharpened);
  if (op.threshold <= 0) return sharpened;

  const difference = resources.own(new cv.Mat());
  const mask = resources.own(new cv.Mat());
  cv.absdiff(rgb, blurred, difference);
  // Differences are integer bytes. Ceil preserves >= for fractional imported thresholds.
  const threshold = Math.ceil(op.threshold);
  const cutoff = resources.own(
    new cv.Mat(rgb.rows, rgb.cols, cv.CV_8UC3, new cv.Scalar(threshold, threshold, threshold)),
  );
  cv.compare(difference, cutoff, mask, cv.CMP_GE);
  const output = copy(cv, resources, rgb);
  // A 3-channel mask applies the threshold independently to R, G and B.
  sharpened.copyTo(output, mask);
  return output;
}

/**
 * Native OpenCV blur/filter/Canny operations. The caller retains source ownership;
 * every result and intermediate allocation belongs to resources until detached.
 */
export function runOpenCvFilter(
  cv: OpenCvRuntime,
  resources: OpenCvResources,
  source: Mat,
  op: BlurOp | FilterOp | CannyOp,
): Mat {
  if (!op.enabled) return copy(cv, resources, source);

  if (op.type === "canny") {
    const gray = convertColor(cv, resources, source, cv.COLOR_RGBA2GRAY);
    const input = op.blurRadius > 0 ? gaussian(cv, resources, gray, op.blurRadius) : gray;
    const edges = resources.own(new cv.Mat());
    cv.Canny(input, edges, op.t1, op.t2, 3, op.l2gradient ?? false);
    // Binary edge maps have opaque alpha, independently of source transparency.
    return convertColor(cv, resources, edges, cv.COLOR_GRAY2RGBA);
  }

  if (
    (op.type === "blur" && op.radius === 0) ||
    (op.type === "filter" && op.kind !== "bilateral" && op.radius === 0) ||
    (op.type === "filter" && op.kind === "unsharp" && op.amount === 0)
  ) {
    return copy(cv, resources, source);
  }

  const rgb = convertColor(cv, resources, source, cv.COLOR_RGBA2RGB);
  const kind = op.type === "blur" ? "box" : op.kind;
  const kernel = op.radius * 2 + 1;
  let filtered: Mat;
  if (op.type === "filter" && kind === "unsharp") {
    filtered = unsharp(cv, resources, rgb, op);
  } else if (kind === "gaussian") {
    filtered = gaussian(cv, resources, rgb, op.radius);
  } else {
    filtered = resources.own(new cv.Mat());
    if (kind === "box") {
      cv.blur(rgb, filtered, new cv.Size(kernel, kernel), new cv.Point(-1, -1), cv.BORDER_REPLICATE);
    } else if (kind === "median") {
      // OpenCV medianBlur defines BORDER_REPLICATE internally and exposes no border argument.
      cv.medianBlur(rgb, filtered, kernel);
    } else if (op.type === "filter" && kind === "bilateral") {
      cv.bilateralFilter(rgb, filtered, op.bilateralRadius * 2 + 1, op.sigmaColor, op.sigmaSpace, cv.BORDER_REPLICATE);
    } else {
      throw new Error(`不支持的 OpenCV 滤波类型：${kind}`);
    }
  }
  return preserveAlpha(cv, resources, source, filtered);
}
