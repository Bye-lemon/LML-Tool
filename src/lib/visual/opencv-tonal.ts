import type { Mat } from "@techstark/opencv-js";
import type { ClaheOp, DistanceTransformOp, EqualizeOp, GammaOp, GrayscaleOp, ThresholdOp } from "@/lib/cv-bench/ops";
import { convertColor, preserveAlpha } from "./opencv-mat";
import type { OpenCvResources, OpenCvRuntime } from "./opencv-runtime";

type TonalOp = GrayscaleOp | EqualizeOp | ClaheOp | GammaOp | ThresholdOp | DistanceTransformOp;

/** OpenCV Lab lightness replaces the previous approximate RGB luminance scaling. */
function adjustLightness(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: EqualizeOp | ClaheOp): Mat {
  const rgb = convertColor(cv, resources, source, cv.COLOR_RGBA2RGB);
  const lab = convertColor(cv, resources, rgb, cv.COLOR_RGB2Lab);
  const channels = resources.own(new cv.MatVector());
  cv.split(lab, channels);
  // MatVector.get() returns a separate WASM handle that also requires deletion.
  const lightness = resources.own(channels.get(0));
  const a = resources.own(channels.get(1));
  const b = resources.own(channels.get(2));
  const adjusted = resources.own(new cv.Mat());
  if (op.type === "equalize") {
    cv.equalizeHist(lightness, adjusted);
  } else {
    const clahe = resources.own(new cv.CLAHE(op.clipLimit, new cv.Size(op.tilesX, op.tilesY)));
    clahe.apply(lightness, adjusted);
  }
  const outputChannels = resources.own(new cv.MatVector());
  outputChannels.push_back(adjusted);
  outputChannels.push_back(a);
  outputChannels.push_back(b);
  const merged = resources.own(new cv.Mat());
  cv.merge(outputChannels, merged);
  const result = convertColor(cv, resources, merged, cv.COLOR_Lab2RGB);
  return preserveAlpha(cv, resources, source, result);
}

/** Input ownership stays with the caller; every returned or temporary Mat belongs to resources. */
export function runOpenCvTonal(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, op: TonalOp): Mat {
  switch (op.type) {
    case "grayscale": {
      const gray = convertColor(cv, resources, source, cv.COLOR_RGBA2GRAY);
      return preserveAlpha(cv, resources, source, gray);
    }
    case "equalize":
    case "clahe":
      return adjustLightness(cv, resources, source, op);
    case "gamma": {
      // Only the 256-entry parameter LUT is built in JS; cv.LUT processes all image pixels.
      const lut = resources.own(new cv.Mat(1, 256, cv.CV_8UC1));
      for (let value = 0; value < 256; value++) {
        lut.data[value] = Math.round(255 * (value / 255) ** (1 / op.gamma));
      }
      const rgb = convertColor(cv, resources, source, cv.COLOR_RGBA2RGB);
      const result = resources.own(new cv.Mat());
      cv.LUT(rgb, lut, result);
      return preserveAlpha(cv, resources, source, result);
    }
    case "threshold": {
      const gray = convertColor(cv, resources, source, cv.COLOR_RGBA2GRAY);
      const result = resources.own(new cv.Mat());
      const polarity = op.invert ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY;
      if (op.mode === "adaptive-mean" || op.mode === "adaptive-gaussian") {
        const method = op.mode === "adaptive-mean" ? cv.ADAPTIVE_THRESH_MEAN_C : cv.ADAPTIVE_THRESH_GAUSSIAN_C;
        cv.adaptiveThreshold(gray, result, 255, method, polarity, op.blockSize, op.C);
      } else {
        cv.threshold(
          gray,
          result,
          op.mode === "otsu" ? 0 : op.thresh,
          255,
          polarity | (op.mode === "otsu" ? cv.THRESH_OTSU : 0),
        );
      }
      return convertColor(cv, resources, result, cv.COLOR_GRAY2RGBA);
    }
    case "distanceTransform": {
      // Native semantics: zero is background, any nonzero gray value is foreground.
      // Thresholding is an explicit preceding pipeline step; do not insert Otsu here.
      const gray = convertColor(cv, resources, source, cv.COLOR_RGBA2GRAY);
      const distances = resources.own(new cv.Mat());
      cv.distanceTransform(gray, distances, cv.DIST_L2, cv.DIST_MASK_PRECISE, cv.CV_32F);
      const normalized = resources.own(new cv.Mat());
      cv.normalize(distances, normalized, 0, 255, cv.NORM_MINMAX, cv.CV_8U);
      return convertColor(cv, resources, normalized, cv.COLOR_GRAY2RGBA);
    }
  }
}
