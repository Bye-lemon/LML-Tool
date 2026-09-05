import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import console from "node:console";
import { Worker } from "node:worker_threads";
import { URL, fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = async (path) => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
  });
  return `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
};
const workerUrl = await bundle("../../src/lib/nlp-pattern-evaluation.worker.ts");
const client = await import(await bundle("../../src/lib/nlp-pattern-evaluation-client.ts"));
let spawned = 0,
  terminated = 0;
class BrowserWorkerAdapter {
  onmessage = null;
  onerror = null;
  constructor() {
    spawned++;
    this.worker = new Worker(
      `const { parentPort, workerData } = require("node:worker_threads"); globalThis.self = {postMessage: (data) => parentPort.postMessage(data)}; import(workerData.url).then(() => parentPort.on("message", (data) => self.onmessage({data})));`,
      { eval: true, workerData: { url: workerUrl } },
    );
    this.worker.on("message", (data) => this.onmessage?.({ data }));
    this.worker.on("error", (error) => this.onerror?.(error));
  }
  postMessage(value) {
    this.worker.postMessage(value);
  }
  terminate() {
    terminated++;
    return this.worker.terminate();
  }
}
const current = {
  method: "regex",
  source: "(a+)+$",
  flags: "u",
  format: "lines",
  overlap: "all",
  ignoreAsciiCase: false,
  label: "",
};
const sample = (key, text) => ({
  key,
  file: "adversarial.jsonl",
  line: Number(key) + 1,
  text,
  expected: [],
  error: null,
});
const request = {
  cases: [sample("0", `${"a".repeat(40)}!`), sample("1", "b")],
  current,
  baseline: { ...current, method: "kmp", source: "a" },
  settings: {
    goldField: "expected_spans",
    coordinates: "utf16",
    matchLabels: false,
    caseTimeoutMs: 100,
    totalBudgetMs: 10000,
  },
  manifest: { test: "real non-cooperative regex" },
};
const report = await client.runPatternEvaluation(request, { workerFactory: () => new BrowserWorkerAdapter() });
assert.equal(report.rows[0].current.status, "timeout");
assert.equal(report.rows[0].baseline.status, "ok");
assert.equal(report.rows[0].baseline.fp.length, 40);
assert.equal(report.rows[1].current.status, "ok");
assert.equal(report.rows[1].baseline.status, "ok");
assert.ok(spawned >= 2, "a timed-out worker must be replaced");
assert.equal(terminated, spawned, "every real thread must be released");
const bounded = await client.runPatternEvaluation(
  {
    ...request,
    cases: Array.from({ length: 30 }, (_, index) => sample(String(index), `${"a".repeat(40)}!`)),
    baseline: undefined,
    settings: { ...request.settings, totalBudgetMs: 1000 },
  },
  { workerFactory: () => new BrowserWorkerAdapter() },
);
assert.equal(bounded.rows.length, 30, "budget exhaustion must preserve all requested records");
assert.ok(bounded.rows.some((row) => row.current.status === "timeout"));
assert.ok(bounded.rows.some((row) => row.current.status === "not-run"));
assert.ok(
  bounded.rows.every((row) => row.current.status !== "ok"),
  "timeouts must not become correct empty predictions",
);
const controller = new globalThis.AbortController();
controller.abort();
await assert.rejects(
  client.runPatternEvaluation(request, { signal: controller.signal, workerFactory: () => new BrowserWorkerAdapter() }),
  { name: "AbortError" },
);
assert.equal(terminated, spawned);
console.log(
  "Real evaluation Worker passed: catastrophic regex terminated, baseline preserved, next sample recovered, total budget retained pending cases, abort respected, all threads released.",
);
