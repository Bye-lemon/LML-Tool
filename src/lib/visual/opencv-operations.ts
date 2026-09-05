import type { Mat } from "@techstark/opencv-js";
import type { CvOp, HsvInRangeOp, MorphOp, MorphologyFullOp } from "@/lib/cv-bench/ops";
import { validateHsvRange } from "@/lib/hsv-threshold/hsv";
import { validateMorphologyParams, type MorphologyParams } from "@/lib/morphology/params";
import { getOpenCv, OpenCvResources, type OpenCvRuntime } from "./opencv-runtime";
import { assertOperationAllocation, assertVisualDimensions } from "@/lib/cv-bench/allocation";
import { validatePipeline } from "@/lib/cv-bench/schema";
import { convertColor, matToImageData } from "./opencv-mat";
import { runOpenCvGeometry } from "./opencv-geometry";
import { runOpenCvTonal } from "./opencv-tonal";
import { runOpenCvFilter } from "./opencv-filters";

export type OpenCvOp = CvOp;

function assertImage(image: ImageData): void {
  if (
    !Number.isSafeInteger(image.width) ||
    !Number.isSafeInteger(image.height) ||
    image.width <= 0 ||
    image.height <= 0 ||
    !(image.data instanceof Uint8ClampedArray) ||
    image.data.length !== image.width * image.height * 4
  ) {
    throw new Error("OpenCV 输入须为有效的 RGBA8 图像");
  }
}

function hsvMask(rgba: Mat, op: HsvInRangeOp, cv: OpenCvRuntime, resources: OpenCvResources): Mat {
  const issue = validateHsvRange(op.range);
  if (issue) throw new Error(issue);
  const rgb = resources.own(new cv.Mat());
  const hsv = resources.own(new cv.Mat());
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
  resources.release(rgb);
  const { hmin, hmax, smin, smax, vmin, vmax } = op.range;
  const lower = resources.own(new cv.Mat(hsv.rows, hsv.cols, cv.CV_8UC3, new cv.Scalar(hmin, smin, vmin)));
  const upper = resources.own(
    new cv.Mat(hsv.rows, hsv.cols, cv.CV_8UC3, new cv.Scalar(hmin <= hmax ? hmax : 180, smax, vmax)),
  );
  const mask = resources.own(new cv.Mat());
  cv.inRange(hsv, lower, upper, mask);
  if (hmin > hmax) {
    lower.setTo(new cv.Scalar(0, smin, vmin));
    upper.setTo(new cv.Scalar(hmax, smax, vmax));
    const lowHueMask = resources.own(new cv.Mat());
    cv.inRange(hsv, lower, upper, lowHueMask);
    cv.bitwise_or(mask, lowHueMask, mask);
  }
  return convertColor(cv, resources, mask, cv.COLOR_GRAY2RGBA);
}

function morphParams(op: MorphOp | MorphologyFullOp): MorphologyParams {
  if (op.type === "morphology") {
    return {
      op: op.morph,
      kernelSize: op.kernelSize,
      shape: op.shape,
      iterations: op.iterations,
      binary: op.binary,
      binaryThreshold: op.binaryThreshold,
    };
  }
  return {
    op: op.type === "morphOpen" ? "open" : "close",
    kernelSize: op.kernel,
    shape: "rect",
    iterations: op.iterations,
    binary: true,
    binaryThreshold: 127,
  };
}

function morphology(rgba: Mat, op: MorphOp | MorphologyFullOp, cv: OpenCvRuntime, resources: OpenCvResources): Mat {
  const params = morphParams(op);
  const issue = validateMorphologyParams(params);
  if (issue) throw new Error(issue);
  const gray = resources.own(new cv.Mat());
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  if (params.binary) cv.threshold(gray, gray, params.binaryThreshold, 255, cv.THRESH_BINARY);
  const shape = { rect: cv.MORPH_RECT, cross: cv.MORPH_CROSS, ellipse: cv.MORPH_ELLIPSE }[params.shape];
  const kernel = resources.own(cv.getStructuringElement(shape, new cv.Size(params.kernelSize, params.kernelSize)));
  const destination = resources.own(new cv.Mat());
  const operation = {
    erode: cv.MORPH_ERODE,
    dilate: cv.MORPH_DILATE,
    open: cv.MORPH_OPEN,
    close: cv.MORPH_CLOSE,
    gradient: cv.MORPH_GRADIENT,
    tophat: cv.MORPH_TOPHAT,
    blackhat: cv.MORPH_BLACKHAT,
  }[params.op];
  // Explicit zero padding matches toolbox/Python exports. OpenCV's default erosion
  // border is different, so do not omit the final arguments.
  cv.morphologyEx(
    gray,
    destination,
    operation,
    kernel,
    new cv.Point(-1, -1),
    params.iterations,
    cv.BORDER_CONSTANT,
    new cv.Scalar(0),
  );
  return convertColor(cv, resources, destination, cv.COLOR_GRAY2RGBA);
}

/** Exhaustive dispatch: all recipe operations are backed by official OpenCV. */
function runMatOp(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: CvOp): Mat {
  switch (op.type) {
    case "hsvInRange":
      return hsvMask(source, op, cv, resources);
    case "morphOpen":
    case "morphClose":
    case "morphology":
      return morphology(source, op, cv, resources);
    case "crop":
    case "resize":
    case "reshape":
    case "affineWarp":
    case "perspectiveWarp":
      return runOpenCvGeometry(cv, resources, source, op);
    case "grayscale":
    case "equalize":
    case "clahe":
    case "gamma":
    case "threshold":
    case "distanceTransform":
      return runOpenCvTonal(cv, resources, source, op);
    case "blur":
    case "filter":
    case "canny":
      return runOpenCvFilter(cv, resources, source, op);
    default: {
      const unsupported: never = op;
      throw new Error("不支持的 OpenCV 算子：" + String(unsupported));
    }
  }
}

/** Keep pixels in WASM between steps. Each scope releases intermediates even on failure. */
export async function createOpenCvSession(image: ImageData) {
  assertImage(image);
  assertVisualDimensions(image.width, image.height);
  const cv = await getOpenCv();
  let current: Mat | undefined = cv.matFromImageData(image);
  const getCurrent = (): Mat => {
    if (!current) throw new Error("OpenCV 管线已释放");
    return current;
  };
  return {
    dimensions: () => ({ width: getCurrent().cols, height: getCurrent().rows }),
    run(op: CvOp) {
      if (!op.enabled) return;
      assertOperationAllocation({ width: getCurrent().cols, height: getCurrent().rows }, op);
      const resources = new OpenCvResources();
      try {
        const next = runMatOp(cv, resources, getCurrent(), op);
        if (next === current) throw new Error("OpenCV 算子必须返回独立输出");
        current?.delete();
        current = resources.detach(next);
      } finally {
        resources.dispose();
      }
    },
    toImageData: () => matToImageData(getCurrent()),
    dispose() {
      current?.delete();
      current = undefined;
    },
  };
}

/** Single-operation compatibility API. Full pipelines use one session for all steps. */
export async function runOpenCvOp(image: ImageData, op: OpenCvOp): Promise<ImageData> {
  const validated = validatePipeline({ version: 1, ops: [op] }).ops[0]!;
  const session = await createOpenCvSession(image);
  try {
    session.run(validated);
    return session.toImageData();
  } finally {
    session.dispose();
  }
}
