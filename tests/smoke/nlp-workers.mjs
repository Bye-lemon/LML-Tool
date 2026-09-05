// Run after npm run build: node tests/smoke/nlp-workers.mjs
// Execute the actual production Worker bundles with a minimal message bridge.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { fileURLToPath, URL } from "node:url";
import { setTimeout, clearTimeout } from "node:timers";
import console from "node:console";

const assets = new URL("../../dist/assets/", import.meta.url);
async function runBundle(prefix, request, budget = 5000) {
  const name = (await readdir(assets)).find((item) => item.startsWith(prefix) && item.endsWith(".js"));
  assert.ok(name, `Missing built ${prefix}; run npm run build first`);
  const worker = new Worker(
    `
    const { parentPort, workerData } = require('node:worker_threads');
    globalThis.self = { postMessage: value => parentPort.postMessage({ result: value }) };
    import(workerData).then(() => {
      parentPort.on('message', data => self.onmessage({ data }));
      parentPort.postMessage({ ready: true });
    });
  `,
    { eval: true, workerData: new URL(name, assets).href },
  );
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = setTimeout(() => finish(new Error("Worker startup timeout")), 10000);
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error);
      else resolve(value);
    }
    worker.on("error", finish);
    worker.on("message", (value) => {
      if (value.ready) {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new Error("execution budget exceeded")), budget);
        worker.postMessage(request);
      } else finish(null, value.result);
    });
  });
}

const regex = await runBundle("nlp-regex.worker-", {
  text: "👋 2026-09-05",
  pattern: "(?<year>\\d{4})-\\d{2}-\\d{2}",
  flags: "u",
  batch: false,
});
assert.equal(regex.result.matches[0].start, 3);
assert.deepEqual(
  regex.result.matches[0].captures.find((c) => c.name === "year"),
  { name: "year", value: "2026", start: 3, end: 7 },
);
const request = {
  text: "👋 ababa\nABA",
  method: "kmp",
  patternSource: "aba",
  patternFormat: "lines",
  overlap: "all",
  ignoreAsciiCase: true,
};
const kmp = await runBundle("nlp-pattern.worker-", { kind: "match", request });
assert.deepEqual(kmp.result.matches, [
  { patternIndex: 0, start: 3, end: 6, line: 1 },
  { patternIndex: 0, start: 5, end: 8, line: 1 },
  { patternIndex: 0, start: 9, end: 12, line: 2 },
]);
assert.equal(kmp.result.stats.coveredUnits, 8);
const ahoRequest = { ...request, method: "aho", text: "ushers", patternSource: "he\nshe\nhers" };
const aho = await runBundle("nlp-pattern.worker-", { kind: "match", request: ahoRequest });
assert.deepEqual(aho.result.matches, [
  { patternIndex: 1, start: 1, end: 4, line: 1 },
  { patternIndex: 0, start: 2, end: 4, line: 1 },
  { patternIndex: 2, start: 2, end: 6, line: 1 },
]);
assert.equal(aho.result.stats.coveredUnits, 5);
const resolved = await runBundle("nlp-pattern.worker-", {
  kind: "match",
  request: { ...ahoRequest, overlap: "leftmost-longest" },
});
assert.deepEqual(resolved.result.matches, [{ patternIndex: 1, start: 1, end: 4, line: 1 }]);
assert.equal(resolved.result.stats.candidates, 3);
assert.equal(resolved.result.stats.retained, 1);
const paths = "src/main.ts\r\nsrc/lib/util.ts\nsrc/lib/util.tsx\nsrc\\win.ts";
const glob = await runBundle("nlp-pattern.worker-", {
  kind: "match",
  request: { ...request, method: "glob", text: paths, patternSource: "src/**/*.ts\nsrc/*.ts" },
});
assert.deepEqual(
  glob.result.matches.map((match) => ({
    patternIndex: match.patternIndex,
    text: paths.slice(match.start, match.end),
    line: match.line,
  })),
  [
    { patternIndex: 0, text: "src/main.ts", line: 1 },
    { patternIndex: 1, text: "src/main.ts", line: 1 },
    { patternIndex: 0, text: "src/lib/util.ts", line: 2 },
    { patternIndex: 0, text: "src\\win.ts", line: 4 },
    { patternIndex: 1, text: "src\\win.ts", line: 4 },
  ],
);
const source = "^(?<word>[A-Z]+)(?:-\\d{2})?\\k<word>(?=!)$";
const ast = await runBundle("nlp-pattern.worker-", { kind: "ast", source, flags: "u" });
assert.match(ast.result.parser, /regexpp/);
assert.ok(ast.result.nodes.some((node) => node.type === "CapturingGroup" && node.label.includes("word")));
assert.ok(ast.result.nodes.some((node) => node.type === "Quantifier" && node.raw === "[A-Z]+"));
assert.ok(ast.result.nodes.some((node) => node.type === "Assertion" && node.label === "正向前瞻"));
assert.ok(ast.result.nodes.some((node) => node.type === "Backreference" && node.raw === "\\k<word>"));
assert.ok(ast.result.warnings.some((warning) => warning.includes("DFA")));
for (const node of ast.result.nodes) assert.equal(source.slice(node.start, node.end), node.raw);
const invalidAst = await runBundle("nlp-pattern.worker-", { kind: "ast", source: "(", flags: "u" });
assert.match(invalidAst.error, /unterminated|invalid/i);
await assert.rejects(
  runBundle(
    "nlp-regex.worker-",
    {
      text: "a".repeat(32) + "!",
      pattern: "(a+)+$",
      flags: "",
      batch: false,
    },
    100,
  ),
  /execution budget exceeded/,
);
console.log(
  `Production Worker checks passed: regex captures and hard termination, KMP overlaps, AC suffixes and conflict resolution, path glob, regex AST and syntax rejection (${fileURLToPath(assets)})`,
);
