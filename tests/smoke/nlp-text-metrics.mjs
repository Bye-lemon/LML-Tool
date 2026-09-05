// Compile the browser Worker entry, then execute its message protocol in an
// isolated real thread. No DOM, synchronous fallback or mocked metric results.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import console from "node:console";
import { setTimeout, clearTimeout } from "node:timers";
import { Worker } from "node:worker_threads";
import { fileURLToPath, URL } from "node:url";
import { build } from "esbuild";

const built = await build({
  entryPoints: [fileURLToPath(new URL("../../src/lib/nlp-text-metrics.worker.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  write: false,
});
const workerUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`;
const options = {
  unit: "codepoint",
  normalization: "none",
  lowercase: false,
  whitespace: "preserve",
  wordTokenizer: "intl",
  locale: "zh",
  ngram: 1,
};

function run(mode, before, after) {
  const worker = new Worker(
    `
    const { parentPort, workerData } = require("node:worker_threads");
    globalThis.self = { postMessage: value => parentPort.postMessage(value) };
    import(workerData.url).then(() => self.onmessage({data: workerData.request}));
  `,
    { eval: true, workerData: { url: workerUrl, request: { mode, before, after, options } } },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error("Worker timeout"));
    }, 5000);
    worker.once("message", (message) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(message);
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      void worker.terminate();
      reject(error);
    });
  });
}
const distance = await run("distance", "CA", "ABC");
assert.equal(distance.report.distances.damerauLevenshtein, 2);
assert.equal(distance.report.distances.levenshtein, 3);
const distribution = await run("distribution", "aaab", "abbb");
assert.ok(Math.abs(distribution.report.distribution.jensenShannonDivergence - 0.18872187554086717) < 1e-12);
assert.equal(distribution.report.distribution.frequencyCosine, 0.6);
const oversized = await run("distance", "a".repeat(2001), "b".repeat(2000));
assert.match(oversized.error, /4,000,000/);
console.log("Real compiled Worker passed: unrestricted DL, base-2 JS divergence, cosine and capacity rejection.");
