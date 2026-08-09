import type { ScanParams } from "./params";
import { createRng } from "./seed";
import { edgeShadow, gaussianBlur, grayscale, noise, paperTone, skew } from "./effects";

/**
 * Apply scan effects in fixed order (aligned with make-look-scanned):
 * grayscale → paperTone → blur → noise → edgeShadow → skew
 */
export function runScanEffects(img: ImageData, params: ScanParams, seed: string): ImageData {
  const rng = createRng(seed);
  const noiseRng = rng.fork();
  const skewRng = rng.fork();

  let out = img;
  if (params.grayscale) out = grayscale(out);
  if (params.paperTone > 0) out = paperTone(out, params.paperTone);
  if (params.blur > 0) out = gaussianBlur(out, params.blur);
  if (params.noise > 0) out = noise(out, params.noise, () => noiseRng.normFloat64());
  if (params.edgeShadow > 0) out = edgeShadow(out, params.edgeShadow);
  if (params.skew > 0) out = skew(out, params.skew, () => skewRng.float64());
  return out;
}
