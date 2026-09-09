// Run after a production build: node tests/smoke/visual-opencv.mjs [build-directory]
// Execute the emitted ES Worker and its lazy OpenCV chunk with browser-like
// globals. No Node path/fs fallback or external network is available to OpenCV.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { URL, pathToFileURL } from "node:url";
import { resolve, sep } from "node:path";
import process from "node:process";
import { setTimeout, clearTimeout } from "node:timers";
import { performance } from "node:perf_hooks";
import console from "node:console";

const assets = pathToFileURL(resolve(process.argv[2] ?? "dist", "assets") + sep);
const files = await readdir(assets);
const workerFile = files.find((name) => name.startsWith("processing.worker-") && name.endsWith(".js"));
assert.ok(workerFile, "Missing production processing Worker; run npm run build first");
assert.ok(
  files.some((name) => name.startsWith("opencv-loader-") && name.endsWith(".js")),
  "Missing local OpenCV lazy chunk",
);

async function runPipeline(request) {
  const worker = new Worker(
    `
    const { parentPort, workerData } = require('node:worker_threads');
    class ImageData {
      constructor(dataOrWidth, widthOrHeight, height) {
        if (typeof dataOrWidth === 'number') {
          this.width = dataOrWidth;
          this.height = widthOrHeight;
          this.data = new Uint8ClampedArray(this.width * this.height * 4);
        } else {
          this.data = dataOrWidth;
          this.width = widthOrHeight;
          this.height = height ?? dataOrWidth.length / 4 / this.width;
        }
      }
    }
    globalThis.ImageData = ImageData;
    globalThis.WorkerGlobalScope = class WorkerGlobalScope {};
    globalThis.self = globalThis;
    self.location = { href: workerData };
    self.postMessage = message => parentPort.postMessage(message);
    globalThis.importScripts = () => { throw new Error('Unexpected importScripts'); };
    globalThis.fetch = () => { throw new Error('Unexpected network access'); };
    globalThis.process = undefined;
    globalThis.module = undefined;
    globalThis.exports = undefined;
    globalThis.require = undefined;
    import(workerData).then(() => {
      parentPort.on('message', data => self.onmessage({ data }));
      parentPort.postMessage({ kind: 'ready' });
    });
  `,
    { eval: true, workerData: new URL(workerFile, assets).href },
  );
  return new Promise((resolve, reject) => {
    const progress = [];
    let settled = false;
    const timeout = setTimeout(() => finish(new Error("Production OpenCV Worker timeout")), 30_000);
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      void worker.terminate();
      if (error) reject(error);
      else resolve({ result, progress });
    }
    worker.on("error", finish);
    worker.on("message", (message) => {
      if (message.kind === "ready") worker.postMessage(request);
      else if (message.kind === "progress") progress.push(message.step);
      else if (message.kind === "error") finish(new Error(message.error.message));
      else if (message.kind === "result") finish(null, message.result);
    });
  });
}

const width = 9;
const height = 7;
const pixels = new Uint8ClampedArray(width * height * 4);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    pixels[offset + 1] = x >= 2 && x <= 6 && y >= 1 && y <= 5 ? 255 : 0;
    pixels[offset + 3] = 255;
  }
}
const start = performance.now();
const { result, progress } = await runPipeline({
  width,
  height,
  pixels: pixels.buffer,
  previewMaxSide: 4,
  pipeline: {
    version: 1,
    ops: [
      {
        id: "green",
        type: "hsvInRange",
        enabled: true,
        range: { hmin: 35, hmax: 77, smin: 100, smax: 255, vmin: 100, vmax: 255 },
      },
      {
        id: "erode",
        type: "morphology",
        enabled: true,
        morph: "erode",
        kernelSize: 3,
        iterations: 1,
        shape: "rect",
        binary: true,
        binaryThreshold: 127,
      },
    ],
  },
});
assert.equal(result.image.width, width);
assert.equal(result.image.height, height);
assert.ok(result.preview.width <= 4 && result.preview.height <= 4);
const whitePixels = Array.from(result.image.data).filter((value, index) => index % 4 === 0 && value === 255).length;
assert.equal(whitePixels, 9, "5x5 green region must become 3x3 after erode");
assert.equal(result.steps.length, 2);
assert.ok(result.steps.every((step) => step.backend === "opencv" && step.status === "completed"));
assert.equal(progress.filter((step) => step.status === "completed").length, 2);

// Exercise each recipe type independently so color/alpha checks cannot be hidden
// by an earlier threshold operation in a long mixed pipeline.
const source = new Uint8ClampedArray(width * height * 4);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    source.set(
      x >= 2 && x <= 6 && y >= 1 && y <= 5
        ? [40 + x * 20, 160 + y * 10, 30, (x * 29 + y * 17) % 256]
        : [0, 0, 0, (x * 29 + y * 17) % 256],
      i,
    );
  }
}
const initialSource = source.slice();
const alphaAt = (x, y) => source[(y * width + x) * 4 + 3];
const corners = (w, h) => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];
const affine = {
  type: "affineWarp",
  rotationDeg: 0,
  scale: 1,
  translateX: 0,
  translateY: 0,
  flipH: false,
  flipV: false,
  shearX: 0,
  outputMode: "fixed",
  outW: width,
  outH: height,
};
const cases = [
  { op: { type: "crop", x: 1, y: 1, width: 5, height: 3 }, w: 5, h: 3, alpha: (x, y) => alphaAt(x + 1, y + 1) },
  { op: { type: "grayscale" }, alpha: alphaAt },
  { op: { type: "equalize" }, alpha: alphaAt },
  { op: { type: "blur", radius: 1 }, alpha: alphaAt },
  { op: { type: "hsvInRange", range: { hmin: 0, hmax: 180, smin: 0, smax: 255, vmin: 100, vmax: 255 } } },
  { op: { type: "morphOpen", kernel: 3, iterations: 1 } },
  { op: { type: "morphClose", kernel: 3, iterations: 1 } },
  {
    op: {
      type: "morphology",
      morph: "gradient",
      kernelSize: 3,
      shape: "ellipse",
      iterations: 1,
      binary: true,
      binaryThreshold: 127,
    },
  },
  {
    op: {
      type: "filter",
      kind: "gaussian",
      radius: 1,
      bilateralRadius: 2,
      sigmaColor: 30,
      sigmaSpace: 5,
      amount: 1,
      threshold: 0,
    },
    alpha: alphaAt,
  },
  { op: { ...affine, translateX: 1 }, alpha: (x, y) => (x > 0 ? alphaAt(x - 1, y) : 0) },
  {
    op: { type: "resize", mode: "absolute", width: 6, height: 5, scale: 1, interp: "nearest", keepAspect: false },
    w: 6,
    h: 5,
    alpha: (x, y) => alphaAt(Math.floor((x * width) / 6), Math.floor((y * height) / 5)),
  },
  {
    op: { type: "reshape", mode: "pad", width: 12, height: 10, fillR: 0, fillG: 0, fillB: 0 },
    w: 12,
    h: 10,
    alpha: (x, y) => (x >= 1 && x < 10 && y >= 1 && y < 8 ? alphaAt(x - 1, y - 1) : 255),
  },
  { op: { type: "distanceTransform" } },
  { op: { type: "clahe", clipLimit: 2, tilesX: 2, tilesY: 2 }, alpha: alphaAt },
  { op: { type: "gamma", gamma: 1.7 }, alpha: alphaAt },
  { op: { type: "canny", blurRadius: 1, t1: 40, t2: 100, l2gradient: true } },
  { op: { type: "threshold", mode: "adaptive-gaussian", thresh: 127, blockSize: 3, C: 2, invert: false } },
  { op: { type: "perspectiveWarp", points: corners(width, height), outW: width, outH: height }, alpha: alphaAt },
];
assert.equal(new Set(cases.map(({ op }) => op.type)).size, 18, "Smoke must exercise all 18 distinct operation types");
for (const { op, w = width, h = height, alpha = () => 255 } of cases) {
  const { result: single, progress: reports } = await runPipeline({
    width,
    height,
    pixels: source.buffer,
    previewMaxSide: 4,
    pipeline: { version: 1, ops: [{ id: op.type, enabled: true, ...op }] },
  });
  assert.deepEqual([single.image.width, single.image.height], [w, h], `${op.type}: output dimensions`);
  assert.equal(single.image.data.length, w * h * 4, `${op.type}: RGBA byte count`);
  assert.ok(single.preview.width <= 4 && single.preview.height <= 4, `${op.type}: separate bounded preview`);
  assert.equal(single.steps.length, 1, `${op.type}: one step report`);
  assert.equal(single.steps[0].type, op.type);
  assert.equal(single.steps[0].backend, "opencv", `${op.type}: no JS fallback`);
  assert.equal(single.steps[0].status, "completed");
  assert.deepEqual(single.steps[0].input, { width, height });
  assert.deepEqual(single.steps[0].output, { width: w, height: h });
  assert.equal(reports.filter((step) => step.status === "completed").length, 1);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      assert.equal(single.image.data[(y * w + x) * 4 + 3], alpha(x, y), `${op.type}: alpha at (${x}, ${y})`);
    }
}
assert.deepEqual(source, initialSource, "Worker requests must not mutate caller pixels");

const mixedOps = [
  {
    id: "select",
    type: "hsvInRange",
    enabled: true,
    range: { hmin: 35, hmax: 77, smin: 100, smax: 255, vmin: 100, vmax: 255 },
  },
  {
    id: "grow",
    type: "resize",
    enabled: true,
    mode: "scale",
    width,
    height,
    scale: 2,
    interp: "nearest",
    keepAspect: false,
  },
  {
    id: "clean",
    type: "morphology",
    enabled: true,
    morph: "erode",
    kernelSize: 3,
    shape: "rect",
    iterations: 1,
    binary: true,
    binaryThreshold: 127,
  },
  { id: "pad", type: "reshape", enabled: true, mode: "pad", width: 20, height: 16, fillR: 0, fillG: 0, fillB: 0 },
  { id: "warp", enabled: true, ...affine, outW: 20, outH: 16, interp: "nearest", opaqueBackground: true },
  { id: "crop", type: "crop", enabled: true, x: 1, y: 1, width: 18, height: 14 },
  {
    id: "perspective",
    type: "perspectiveWarp",
    enabled: true,
    points: corners(18, 14),
    outW: 18,
    outH: 14,
    interp: "nearest",
    opaqueBackground: true,
  },
  { id: "disabled-gamma", type: "gamma", enabled: false, gamma: 2 },
];
const { result: mixed, progress: mixedProgress } = await runPipeline({
  width,
  height,
  pixels: pixels.buffer,
  previewMaxSide: 4,
  pipeline: { version: 1, ops: mixedOps },
});
assert.deepEqual([mixed.image.width, mixed.image.height], [18, 14]);
assert.ok(mixed.preview.width <= 4 && mixed.preview.height <= 4);
assert.equal(mixed.steps.length, mixedOps.length);
assert.ok(mixed.steps.every((step) => step.backend === "opencv"));
assert.equal(mixed.steps.at(-1).status, "skipped");
assert.equal(mixedProgress.filter((step) => step.status === "completed").length, 7);
assert.equal(
  Array.from(mixed.image.data).filter((value, i) => i % 4 === 0 && value === 255).length,
  64,
  "10x10 resized mask erodes to 8x8 and survives subsequent geometry",
);
for (let i = 0; i < mixed.image.data.length; i += 4) {
  const value = mixed.image.data[i];
  assert.ok(value === 0 || value === 255, "Mixed mask pipeline cannot introduce gray values");
  assert.deepEqual(Array.from(mixed.image.data.slice(i, i + 4)), [value, value, value, 255]);
}
console.log(
  `Production OpenCV Worker passed: all 18 types use OpenCV, exact alpha/dimensions, offline lazy runtime, HSV → morphology and mixed mask geometry, full resolution + separate preview (${Math.round(performance.now() - start)} ms).`,
);
