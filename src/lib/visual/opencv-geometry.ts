import type { Mat } from "@techstark/opencv-js";
import type { AffineWarpBenchOp, CropOp, PerspectiveWarpOp, ReshapeOp, ResizeOp } from "@/lib/cv-bench/ops";
import { buildAffineMatrix } from "@/lib/affine-warp/matrix";
import { resolveAffineOutput } from "@/lib/affine-warp/warp";
import { resolveResizeOutputSize } from "@/lib/image-resize/resize";
import { destinationQuad, validateQuadPoints } from "@/lib/perspective-warp/params";
import type { OpenCvResources, OpenCvRuntime } from "./opencv-runtime";

export type OpenCvGeometryOp = CropOp | ResizeOp | ReshapeOp | AffineWarpBenchOp | PerspectiveWarpOp;

function copyMat(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat): Mat {
  const output = resources.own(new cv.Mat());
  // In this build Mat.clone is Embind's handle clone, not cv::Mat::clone.
  // copyTo guarantees independent, continuous pixel storage, including for a ROI.
  source.copyTo(output);
  return output;
}

function crop(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: CropOp): Mat {
  const x = Math.max(0, Math.min(source.cols - 1, Math.floor(op.x)));
  const y = Math.max(0, Math.min(source.rows - 1, Math.floor(op.y)));
  const width = Math.max(1, Math.min(source.cols - x, Math.floor(op.width)));
  const height = Math.max(1, Math.min(source.rows - y, Math.floor(op.height)));
  const roi = resources.own(source.roi(new cv.Rect(x, y, width, height)));
  return copyMat(cv, resources, roi);
}

function resize(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: ResizeOp): Mat {
  const { outW, outH, drawW, drawH, offsetX, offsetY } = resolveResizeOutputSize(source.cols, source.rows, op);
  const resized = resources.own(new cv.Mat());
  // Match exported OpenCV scripts, including OpenCV's floor-based INTER_NEAREST mapping.
  cv.resize(
    source,
    resized,
    new cv.Size(drawW, drawH),
    0,
    0,
    op.interp === "nearest" ? cv.INTER_NEAREST : cv.INTER_LINEAR,
  );
  if (outW === drawW && outH === drawH) return resized;
  const output = resources.own(new cv.Mat());
  cv.copyMakeBorder(
    resized,
    output,
    offsetY,
    outH - drawH - offsetY,
    offsetX,
    outW - drawW - offsetX,
    cv.BORDER_CONSTANT | cv.BORDER_ISOLATED,
    new cv.Scalar(0, 0, 0, 255),
  );
  return output;
}

function reshape(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: ReshapeOp): Mat {
  const width = Math.max(1, Math.round(op.width));
  const height = Math.max(1, Math.round(op.height));
  if (op.mode === "reinterpret") {
    if (width * height !== source.cols * source.rows) throw new Error("reinterpret 要求输入与输出像素总数相等");
    const packed = source.isContinuous() ? source : copyMat(cv, resources, source);
    // The installed OpenCV.js build does not export Mat.reshape. Its official
    // matFromArray factory rewraps an unchanged RGBA sequence at the new dimensions.
    // Snapshot before allocating: WASM memory growth can invalidate a heap-backed view.
    return resources.own(cv.matFromArray(height, width, cv.CV_8UC4, packed.data.slice()));
  }

  // Preserve the existing distinction when clipping an odd difference: crop starts
  // at floor((source-target)/2); pad centers by floor((target-source)/2).
  const padX = Math.floor((width - source.cols) / 2);
  const padY = Math.floor((height - source.rows) / 2);
  const srcX = op.mode === "crop" ? Math.max(0, Math.floor((source.cols - width) / 2)) : Math.max(0, -padX);
  const srcY = op.mode === "crop" ? Math.max(0, Math.floor((source.rows - height) / 2)) : Math.max(0, -padY);
  const dstX = Math.max(0, padX);
  const dstY = Math.max(0, padY);
  const copyW = Math.min(source.cols - srcX, width - dstX);
  const copyH = Math.min(source.rows - srcY, height - dstY);
  const roi = resources.own(source.roi(new cv.Rect(srcX, srcY, copyW, copyH)));
  const output = resources.own(new cv.Mat());
  cv.copyMakeBorder(
    roi,
    output,
    dstY,
    height - copyH - dstY,
    dstX,
    width - copyW - dstX,
    cv.BORDER_CONSTANT | cv.BORDER_ISOLATED,
    new cv.Scalar(op.fillR, op.fillG, op.fillB, 255),
  );
  return output;
}

function makeOpaque(cv: OpenCvRuntime, resources: OpenCvResources, output: Mat): void {
  const rgb = resources.own(new cv.Mat());
  cv.cvtColor(output, rgb, cv.COLOR_RGBA2RGB);
  // RGB→RGBA creates alpha=255 without touching RGB, including the copied source region.
  cv.cvtColor(rgb, output, cv.COLOR_RGB2RGBA);
}

function affine(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: AffineWarpBenchOp): Mat {
  const forward = buildAffineMatrix(op, source.cols, source.rows);
  const { matrix, outW, outH } = resolveAffineOutput(op, source.cols, source.rows, forward);
  const transform = resources.own(cv.matFromArray(2, 3, cv.CV_64FC1, matrix));
  const output = resources.own(new cv.Mat());
  cv.warpAffine(
    source,
    output,
    transform,
    new cv.Size(outW, outH),
    op.interp === "nearest" ? cv.INTER_NEAREST : cv.INTER_LINEAR,
    cv.BORDER_CONSTANT,
    new cv.Scalar(0, 0, 0, op.opaqueBackground ? 255 : 0),
  );
  if (op.opaqueBackground) makeOpaque(cv, resources, output);
  return output;
}

function perspective(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: PerspectiveWarpOp): Mat {
  const issue = validateQuadPoints(op.points, source.cols, source.rows);
  if (issue) throw new Error(issue);
  const srcPoints = resources.own(
    cv.matFromArray(
      4,
      1,
      cv.CV_32FC2,
      op.points.flatMap(({ x, y }) => [x, y]),
    ),
  );
  const dstPoints = resources.own(
    cv.matFromArray(
      4,
      1,
      cv.CV_32FC2,
      destinationQuad(op.outW, op.outH).flatMap(({ x, y }) => [x, y]),
    ),
  );
  const transform = resources.own(cv.getPerspectiveTransform(srcPoints, dstPoints));
  const determinant = cv.determinant(transform);
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) {
    throw new Error("单应矩阵不可逆：请检查四个角点");
  }
  const output = resources.own(new cv.Mat());
  cv.warpPerspective(
    source,
    output,
    transform,
    new cv.Size(op.outW, op.outH),
    op.interp === "nearest" ? cv.INTER_NEAREST : cv.INTER_LINEAR,
    cv.BORDER_CONSTANT,
    new cv.Scalar(0, 0, 0, op.opaqueBackground ? 255 : 0),
  );
  if (op.opaqueBackground) makeOpaque(cv, resources, output);
  return output;
}

/** Native geometry on RGBA CV_8UC4. The caller owns source and validates allocation limits. */
export function runOpenCvGeometry(
  cv: OpenCvRuntime,
  resources: OpenCvResources,
  source: Mat,
  op: OpenCvGeometryOp,
): Mat {
  if (!op.enabled) return copyMat(cv, resources, source);
  switch (op.type) {
    case "crop":
      return crop(cv, resources, source, op);
    case "resize":
      return resize(cv, resources, source, op);
    case "reshape":
      return reshape(cv, resources, source, op);
    case "affineWarp":
      return affine(cv, resources, source, op);
    case "perspectiveWarp":
      return perspective(cv, resources, source, op);
  }
}
