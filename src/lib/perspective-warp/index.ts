export type { PerspectiveWarpParams, Point } from "./params";
export {
  DEFAULT_OUTPUT_SIZE,
  defaultInsetQuad,
  defaultOutputSize,
  destinationQuad,
  outputSizeFromQuad,
  parsePerspectiveWarpJson,
  serializePerspectiveWarpParams,
  validateOutputSize,
  validatePerspectiveWarpParams,
  validateQuadPoints,
} from "./params";
export { getPerspectiveTransform, invert3x3, warpPerspective } from "./matrix";
import { destinationQuad, validatePerspectiveWarpParams, type PerspectiveWarpParams } from "./params";
import { getPerspectiveTransform, warpPerspective } from "./matrix";

/** Apply four-point perspective correction (cv-bench `perspectiveWarp` op). */
export function runPerspectiveWarp(img: ImageData, params: PerspectiveWarpParams): ImageData {
  const err = validatePerspectiveWarpParams(params, img.width, img.height);
  if (err) throw new Error(err);
  const dst = destinationQuad(params.outW, params.outH);
  const H = getPerspectiveTransform(params.points, dst);
  return warpPerspective(img, H, params.outW, params.outH, params);
}
export { buildPerspectiveWarpOpenCvScript } from "./opencv-script";
