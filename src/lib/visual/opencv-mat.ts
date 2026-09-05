import type { Mat } from "@techstark/opencv-js";
import type { OpenCvResources, OpenCvRuntime } from "./opencv-runtime";

export function convertColor(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, code: number): Mat {
  const output = resources.own(new cv.Mat());
  cv.cvtColor(source, output, code);
  return output;
}

/** Color operations change RGB while retaining the exact source alpha channel. */
export function preserveAlpha(cv: OpenCvRuntime, resources: OpenCvResources, source: Mat, color: Mat): Mat {
  const output = convertColor(cv, resources, color, color.channels() === 1 ? cv.COLOR_GRAY2RGBA : cv.COLOR_RGB2RGBA);
  // This pinned WASM build exposes split/merge, but not extract/insertChannel.
  const sourceChannels = resources.own(new cv.MatVector());
  const outputChannels = resources.own(new cv.MatVector());
  cv.split(source, sourceChannels);
  cv.split(output, outputChannels);
  const alpha = resources.own(sourceChannels.get(3));
  outputChannels.set(3, alpha);
  cv.merge(outputChannels, output);
  return output;
}

/** Detach the bytes from the WASM heap before releasing the final RGBA Mat. */
export function matToImageData(mat: Mat): ImageData {
  return new ImageData(new Uint8ClampedArray(mat.data), mat.cols, mat.rows);
}
