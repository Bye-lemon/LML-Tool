import fs from "node:fs";
import path from "node:path";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { build } from "vite";
import process from "node:process";
import { log } from "node:console";
const root = process.cwd();
const result = [];
for (const mode of ["baseline", "plain", "candidate"]) {
  await build({ configFile: path.resolve("experiments/mmx-markdown-eval/vite.config.mjs"), mode, logLevel: "warn" });
  const dir = path.resolve(`.cache/mmx-markdown-build/${mode}/assets`);
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".js"));
  const contents = files.map((name) => fs.readFileSync(path.join(dir, name)));
  result.push({
    mode,
    files,
    jsBytes: contents.reduce((sum, data) => sum + data.length, 0),
    gzipBytes: contents.reduce((sum, data) => sum + gzipSync(data).length, 0),
    brotliBytes: contents.reduce((sum, data) => sum + brotliCompressSync(data).length, 0),
  });
}
fs.mkdirSync(path.join(root, ".cache/mmx-markdown"), { recursive: true });
fs.writeFileSync(".cache/mmx-markdown/bundles.json", JSON.stringify(result, null, 2));
log(JSON.stringify(result, null, 2));
