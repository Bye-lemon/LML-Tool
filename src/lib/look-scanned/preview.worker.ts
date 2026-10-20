import { runScanEffects } from "./pipeline";
import { validateScanParams, type ScanParams } from "./params";
import { fnv1a64 } from "./seed";
self.onmessage = (
  event: MessageEvent<
    | { kind: "hash"; pixels: ArrayBuffer }
    | { kind: "image"; pixels: ArrayBuffer; width: number; height: number; params: ScanParams; seed: string }
  >,
) => {
  try {
    if (event.data.kind === "hash") {
      self.postMessage({ seed: fnv1a64(new Uint8Array(event.data.pixels)) });
      return;
    }
    const { pixels, width, height, params, seed } = event.data;
    const error = validateScanParams(params);
    if (error) throw new Error(error);
    const image = runScanEffects(new ImageData(new Uint8ClampedArray(pixels), width, height), params, seed);
    self.postMessage(
      { pixels: image.data.buffer, width: image.width, height: image.height },
      { transfer: [image.data.buffer] },
    );
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
