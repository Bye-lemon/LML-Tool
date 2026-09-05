// Exercise the actual Vite-built dataset Workers in isolated CPU threads.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { setTimeout, clearTimeout } from "node:timers";
import process from "node:process";
import console from "node:console";

const arg = process.argv.indexOf("--dist");
const directory = path.resolve(arg >= 0 ? process.argv[arg + 1] : "dist", "assets");
const files = await readdir(directory);
async function execute(prefix, request) {
  const name = files.find((file) => file.startsWith(`${prefix}.worker-`) && file.endsWith(".js"));
  assert.ok(name, `${prefix} production Worker missing`);
  const worker = new Worker(
    `const { parentPort, workerData } = require('node:worker_threads'); globalThis.self = { postMessage: value => parentPort.postMessage(value) }; import(workerData.url).then(() => self.onmessage({data: workerData.request}));`,
    { eval: true, workerData: { url: pathToFileURL(path.join(directory, name)).href, request } },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error(`${prefix} timeout`));
    }, 15000);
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
const row = (key, text) => ({
  key,
  id: key,
  text,
  group: null,
  error: null,
  values: { text },
  file: "smoke.jsonl",
  line: Number(key) + 1,
});
const unicode = await execute("nlp-unicode-dataset", {
  records: [row("0", "😀\u200b"), row("1", "Ａ"), row("2", "A")],
  manifest: { fingerprint: "smoke-production" },
});
assert.equal(unicode.result.summary.success, 3);
assert.equal(unicode.result.rows[0].positions[0].offset, 2);
assert.equal(unicode.result.collisionGroups.NFKC, 1);
assert.equal(unicode.result.collisionGroups.NFC, 0);
const compared = await execute("nlp-dataset-compare", {
  a: { records: [row("0", "number 42"), row("1", "same content")], manifest: { fingerprint: "a" } },
  b: { records: [row("0", "number 43"), row("1", "same content")], manifest: { fingerprint: "b" } },
  config: {
    normalization: "none",
    lowercase: false,
    collapseWhitespace: false,
    editThreshold: 0.2,
    duplicateScope: "cross",
    featureUnit: "codepoint",
    ngram: 3,
    jaccardThreshold: 0.5,
    pairBudget: 100,
    sameGroup: false,
    checkJson: false,
  },
});
assert.equal(compared.report.pairs[0].distance, 1);
assert.equal(compared.report.pairs[0].status, "review");
assert.equal(compared.report.exactDuplicates.length, 1);
assert.equal(compared.report.scope.scanComplete, true);
assert.ok(compared.report.nearDuplicates.length > 0);
console.log(
  "PASS: production Unicode and dataset comparison Workers; UTF16 locations, normalization collisions, paired numeric regression, exact and verified near duplicates.",
);
