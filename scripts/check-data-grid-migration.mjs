import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import process from "node:process";
import console from "node:console";

const root = path.resolve(import.meta.dirname, "..");
const sourceRoot = path.join(root, "src");
const violations = [];
for (const legacy of ["vendor/reui", "src/components/reui"]) {
  if (fs.existsSync(path.join(root, legacy))) violations.push(`${legacy}: retired ReUI source remains`);
}
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
  for (const name of Object.keys(packageJson[field] ?? {})) {
    if (/(?:^|[/@-])reui(?:$|[/@-])/i.test(name)) violations.push(`${field}: retired dependency ${name}`);
  }
}
if (/@source\s+["'][^"']*reui/i.test(fs.readFileSync(path.join(sourceRoot, "index.css"), "utf8")))
  violations.push("src/index.css: retired ReUI CSS source");
const counts = { records: 0, grids: 0, files: 0 };
function files(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? files(path.join(directory, entry.name))
        : /\.tsx?$/.test(entry.name)
          ? [path.join(directory, entry.name)]
          : [],
    );
}
for (const file of files(sourceRoot)) {
  const source = fs.readFileSync(file, "utf8");
  if (/from\s*["'][^"']*(?:vendor\/reui|components\/reui)[^"']*["']/.test(source))
    violations.push(`${path.relative(root, file)}: production ReUI import`);
  const relative = path.relative(root, file).replaceAll("\\", "/");
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  let found = false;
  function visit(node) {
    if (ts.isImportDeclaration(node) && /(?:\/ui\/table|^\.\/table)$/.test(node.moduleSpecifier.text))
      violations.push(`${relative}: legacy Table import`);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(parsed);
      if (["table", "tbody"].includes(name) && relative !== "src/components/ui/data-grid-primitives.tsx")
        violations.push(`${relative}: raw ${name} outside DataGrid`);
      if (name === "DataGridRecords") {
        counts.records++;
        found = true;
      }
      if (name === "DataGrid" && relative !== "src/components/ui/data-grid.tsx") {
        counts.grids++;
        found = true;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  if (found) counts.files++;
  if (relative.startsWith("src/components/ui/data-grid") && /["']use no memo["']/.test(source))
    violations.push(`${relative}: compiler opt-out`);
}
if (violations.length) {
  console.error(violations.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    `DataGrid migration check passed: ${counts.records} reporting grids, ${counts.grids} typed grids, ${counts.files} consuming files.`,
  );
