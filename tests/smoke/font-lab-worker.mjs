// Build first: npm run build; node tests/smoke/font-lab-worker.mjs
// Exercise the actual browser bundle in a worker, including its bundled WOFF2 decoder.
import assert from "node:assert/strict";
import console from "node:console";
import { setTimeout, clearTimeout } from "node:timers";
import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { Worker } from "node:worker_threads";
const assets = path.resolve("dist/assets");
const file = (await readdir(assets)).find((name) => /^font\.worker-.+\.js$/.test(name));
assert.ok(file, "Build the app before running the font worker smoke check");
const worker = new Worker(
  `const { parentPort } = require("node:worker_threads");
globalThis.self = globalThis;
globalThis.postMessage = (value) => parentPort.postMessage(value);
import(${JSON.stringify(pathToFileURL(path.join(assets, file)).href)}).then(() => {
  parentPort.on("message", (data) => self.onmessage({data}));
  parentPort.postMessage({ready:true});
});`,
  { eval: true },
);
const exchange = (request) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Font worker timed out"));
    }, 15000);
    const message = (value) => {
      cleanup();
      if (value.error) reject(new Error(value.error));
      else resolve(value);
    };
    const cleanup = () => {
      clearTimeout(timer);
      worker.off("message", message);
      worker.off("error", reject);
    };
    worker.once("message", message);
    worker.once("error", reject);
    if (request) worker.postMessage(request);
  });
try {
  await exchange();
  const cjk = await readFile(
    "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
  );
  const latin = await readFile("node_modules/@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2");
  const loaded = await exchange({
    id: 1,
    type: "load",
    slot: "cjk",
    buffer: Uint8Array.from(cjk).buffer,
    name: "cjk.woff2",
  });
  assert.equal(loaded.value.characterCount, 7946);
  await exchange({ id: 2, type: "load", slot: "latin", buffer: Uint8Array.from(latin).buffer, name: "latin.woff2" });
  const result = await exchange({
    id: 3,
    type: "layout",
    params: {
      text: "中文 Agjp AV fi",
      fontSize: 48,
      latinScale: 1.13,
      latinOffset: 0,
      lineHeight: 1.6,
      scriptGap: 0,
      alignment: "ink-center",
      metricSource: "hhea",
      cjkReference: "永国",
      latinReference: "Hx",
      kerning: true,
      ligatures: true,
      fallback: true,
      punctuation: "latin",
    },
  });
  assert.ok(result.value.adjusted.runs.some((run) => run.glyphs.some((glyph) => glyph.path.startsWith("M"))));
  assert.ok(Number.isFinite(result.value.adjusted.latinShift));
  console.log("Built browser Worker: WOFF2 load, cmap count, CJK/Latin shaping and SVG paths passed");
} finally {
  await worker.terminate();
}
