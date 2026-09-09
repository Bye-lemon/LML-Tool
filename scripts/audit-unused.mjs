import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Read-only production reachability audit. Include lazy imports and Worker URL entries;
// tests are intentionally not production roots. Candidates still require semantic review.
const root = process.cwd();
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile).config;
const parsed = ts.parseJsonConfigFileContent(config, ts.sys, root);
const sourceRoot = path.resolve("src");
const files = parsed.fileNames.filter((file) => path.resolve(file).startsWith(sourceRoot + path.sep));
const edges = new Map();
for (const file of files) {
  const content = fs.readFileSync(file, "utf8");
  const specifiers = ts.preProcessFile(content, true, true).importedFiles.map((entry) => entry.fileName);
  for (const match of content.matchAll(/new\s+URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url/g)) {
    specifiers.push(match[1]);
  }
  edges.set(path.resolve(file), specifiers.flatMap((specifier) => {
    const resolved = ts.resolveModuleName(specifier, file, parsed.options, ts.sys).resolvedModule;
    return resolved ? [path.resolve(resolved.resolvedFileName)] : [];
  }));
}
const reachable = new Set();
function visit(file) {
  if (reachable.has(file)) return;
  reachable.add(file);
  for (const dependency of edges.get(file) ?? []) visit(dependency);
}
visit(path.resolve("src/main.tsx"));
const candidates = files.filter((file) => !reachable.has(path.resolve(file)) && !file.endsWith(".d.ts"));
console.log(JSON.stringify({
  sourceFiles: files.length,
  reachableSourceFiles: files.filter((file) => reachable.has(path.resolve(file))).length,
  candidates: candidates.map((file) => path.relative(root, file).replaceAll("\\", "/")),
}, null, 2));
