import cvModule from "@techstark/opencv-js";
import type { OpenCvRuntime } from "./opencv-runtime";

// This module forms a lazy chunk boundary around the CommonJS Promise export.
// Importing that Promise as a module namespace directly can expose `then` as an
// ESM export; a normal default import avoids Promise/namespace assimilation.
export async function initializeOpenCv(): Promise<OpenCvRuntime> {
  return (await cvModule) as OpenCvRuntime;
}
