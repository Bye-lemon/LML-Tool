import type * as OpenCV from "@techstark/opencv-js";

export type OpenCvRuntime = typeof OpenCV;

/** Pinned package contains the OpenCV/WASM runtime; no CDN or runtime download. */
export const OPENCV_ENGINE = "opencv-js@5.0.0";
const INITIALIZATION_TIMEOUT_MS = 30_000;
let runtimePromise: Promise<OpenCvRuntime> | undefined;

/** One lazy runtime per Worker (or JS realm). Never import the large bundle eagerly. */
export function getOpenCv(): Promise<OpenCvRuntime> {
  if (!runtimePromise) {
    runtimePromise = new Promise<OpenCvRuntime>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("OpenCV 初始化超时，请重试")), INITIALIZATION_TIMEOUT_MS);
      void (async () => {
        // Vite emits this dynamic import as a local chunk, including the embedded WASM.
        const { initializeOpenCv } = await import("./opencv-loader");
        const cv = await initializeOpenCv();
        if (typeof cv.Mat !== "function" || typeof cv.cvtColor !== "function") {
          throw new Error("OpenCV 运行时未正确初始化");
        }
        return cv;
      })().then(
        (cv) => {
          clearTimeout(timer);
          resolve(cv);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    }).catch((error: unknown) => {
      runtimePromise = undefined;
      throw new Error("无法载入本地 OpenCV 引擎", { cause: error });
    });
  }
  return runtimePromise;
}

interface OpenCvResource {
  delete(): void;
}

/** Own Mat/MatVector objects explicitly: JavaScript GC does not free their WASM heap. */
export class OpenCvResources {
  private resources = new Set<OpenCvResource>();

  own<T extends OpenCvResource>(resource: T): T {
    this.resources.add(resource);
    return resource;
  }

  release(resource: OpenCvResource): void {
    if (this.resources.delete(resource)) resource.delete();
  }

  /** Transfer ownership to a pipeline without freeing its result. */
  detach<T extends OpenCvResource>(resource: T): T {
    this.resources.delete(resource);
    return resource;
  }

  dispose(): void {
    for (const resource of Array.from(this.resources).reverse()) this.release(resource);
  }
}

export async function withOpenCv<T>(operation: (cv: OpenCvRuntime, resources: OpenCvResources) => T): Promise<T> {
  const cv = await getOpenCv();
  const resources = new OpenCvResources();
  try {
    return await operation(cv, resources);
  } finally {
    resources.dispose();
  }
}
