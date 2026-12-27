// Production gate: diagnostics remain enabled; fail regressions and execute the
// emitted OpenCV Worker with network access prohibited by the smoke harness.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);
const vite = resolve(dirname(require.resolve("vite/package.json")), "bin/vite.js");
const result = spawnSync(process.execPath, [vite, "build", "--configLoader", "native"], {
  encoding: "utf8",
  maxBuffer: 8 * 1024 * 1024,
});
process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
assert.equal(result.status, 0, "Production build failed");
const diagnostics = (result.stdout ?? "") + (result.stderr ?? "");
for (const warning of [
  "externalized for browser compatibility",
  "Use of eval",
  "Circular chunk:",
  "Some chunks are larger",
]) {
  assert.ok(!diagnostics.includes(warning), `Build regression: ${warning}`);
}
const smoke = spawnSync(process.execPath, ["tests/smoke/visual-opencv.mjs"], { stdio: "inherit" });
assert.equal(smoke.status, 0, "Production offline OpenCV smoke failed");
