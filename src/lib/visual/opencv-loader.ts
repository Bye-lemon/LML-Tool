import opencvUrl from "@techstark/opencv-js/dist/opencv.js?url";
import type { OpenCvRuntime } from "./opencv-runtime";

/** The upstream UMD build carries its WASM binary. Load it as a local browser
 * asset rather than bundling unreachable Node fs/crypto branches into the app.
 * globalThis also works in the module Worker used by the processing engine. */
export async function initializeOpenCv(): Promise<OpenCvRuntime> {
  await import(/* @vite-ignore */ opencvUrl);
  const cv = (globalThis as typeof globalThis & { cv?: OpenCvRuntime | Promise<OpenCvRuntime> }).cv;
  if (!cv) throw new Error("本地 OpenCV 资源未导出运行时");
  return await cv;
}
