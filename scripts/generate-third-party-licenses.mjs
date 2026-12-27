import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 从 Cargo.lock 的依赖图生成第三方许可证清单：每个 crate 的 SPDX 标识 + 它自带的 LICENSE 全文。
// 用法：node scripts/generate-third-party-licenses.mjs [--check]

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(ROOT, "src-tauri", "Cargo.toml");
const OUTPUT_DIR = path.join(ROOT, "src-tauri", "licenses");
const OUTPUT_MARKDOWN = path.join(OUTPUT_DIR, "THIRD-PARTY-LICENSES.md");
const OUTPUT_JSON = path.join(OUTPUT_DIR, "THIRD-PARTY-LICENSES.json");
const SCHEMA_VERSION = 1;
const LICENSE_FILE = /^(licen[cs]e|copying|copyright|notice|unlicense)([._-].*)?$/i;
const MAX_TEXT = 128 * 1024;

function readMetadata() {
  const raw = execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--manifest-path", MANIFEST], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

// 只收集 Windows 目标真正会链接的 crate：metadata 会把 Linux/macOS/wasm 的依赖也列出来。
function shippedPackages() {
  const raw = execFileSync(
    "cargo",
    [
      "tree",
      "--locked",
      "--target",
      "x86_64-pc-windows-msvc",
      "--edges",
      "normal,build",
      "--prefix",
      "none",
      "--format",
      "{p}",
      "--manifest-path",
      MANIFEST,
    ],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const ids = new Set();
  for (const line of raw.split("\n")) {
    const match = /^(.+) v(\S+)$/.exec(line.trim());
    if (match) ids.add(`${match[1]}@${match[2]}`);
  }
  return ids;
}

function licenseFiles(pkg) {
  const dir = pkg.manifest_path ? path.dirname(pkg.manifest_path) : null;
  if (!dir || !existsSync(dir)) return [];
  const declared = pkg.license_file ? path.resolve(dir, pkg.license_file) : null;
  const files = [];
  if (declared && existsSync(declared)) files.push(declared);
  for (const name of readdirSync(dir).sort()) {
    if (!LICENSE_FILE.test(name)) continue;
    const full = path.join(dir, name);
    if (declared && full === declared) continue;
    files.push(full);
  }
  return files;
}

function main() {
  const check = process.argv.includes("--check");
  const metadata = readMetadata();
  const shipped = shippedPackages();
  const packages = metadata.packages
    .filter((pkg) => pkg.source !== null && shipped.has(`${pkg.name}@${pkg.version}`))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

  const texts = new Map();
  const rows = [];
  const missing = [];
  for (const pkg of packages) {
    const files = licenseFiles(pkg);
    const ids = [];
    for (const file of files) {
      let text;
      try {
        text = readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
      } catch {
        continue;
      }
      if (!text) continue;
      if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n\n[文本过长已截断]`;
      const id = createHash("sha256").update(text).digest("hex").slice(0, 16);
      if (!texts.has(id)) texts.set(id, { id, text, users: [] });
      texts.get(id).users.push(`${pkg.name}@${pkg.version}`);
      if (!ids.includes(id)) ids.push(id);
    }
    if (ids.length === 0) {
      missing.push({
        id: `${pkg.name}@${pkg.version}`,
        license: pkg.license ?? "未声明",
        repository: pkg.repository ?? "",
      });
    }
    rows.push({
      name: pkg.name,
      version: pkg.version,
      license: pkg.license ?? "未声明",
      licenseIds: ids,
      ...(ids.length === 0 && pkg.repository ? { repository: pkg.repository } : {}),
    });
  }

  const ordered = [...texts.values()].sort((a, b) => a.users[0].localeCompare(b.users[0]));
  const labelOf = (group) => group.users[0].split("@")[0];
  const lines = [];
  lines.push("# 第三方组件许可证", "");
  lines.push("本文件由 `npm run licenses:generate` 依据 `src-tauri/Cargo.lock` 生成，请勿手工编辑。");
  lines.push(`覆盖 ${rows.length} 个第三方 crate，按许可证文本去重后共 ${ordered.length} 份全文。`, "");
  lines.push("## 组件清单", "", "| 组件 | 版本 | 许可证（Cargo.toml 声明） |", "| --- | --- | --- |");
  for (const row of rows) {
    const mark = row.licenseIds.length === 0 ? " (未随包提供许可证文件)" : "";
    lines.push(`| ${row.name} | ${row.version} | ${row.license}${mark} |`);
  }
  lines.push("", "## 许可证全文", "");
  for (const group of ordered) {
    lines.push(`### ${labelOf(group)}`, "");
    lines.push(`适用组件：${group.users.join("、")}`, "");
    const maxBackticks = Math.max(0, ...(group.text.match(/`+/g) ?? []).map((s) => s.length));
    const fence = "`".repeat(Math.max(4, maxBackticks + 1));
    lines.push(`${fence}text`);
    lines.push(group.text);
    lines.push(fence, "");
  }
  if (missing.length > 0) {
    lines.push("## 未随包提供许可证文件的组件", "");
    lines.push(
      "这些 crate 的发布包里没有 LICENSE 文件，只记录 Cargo.toml 声明的 SPDX 标识；许可证全文以上游仓库为准。",
      "",
    );
    for (const item of missing) {
      const repo = item.repository ? ` — ${item.repository}` : "";
      lines.push(`- \`${item.id}\` — ${item.license}${repo}`);
    }
    lines.push("");
  }
  const nextMarkdown = `${lines.join("\n").trimEnd()}\n`;
  // 应用内页面只读取这份结构化清单；Markdown 保留为仓库内可 diff、可离线查阅的同一份数据。
  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    packages: rows,
    licenses: ordered.map(({ id, text }) => ({ id, text })),
  };
  const nextJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const outputs = [
    { path: OUTPUT_MARKDOWN, content: nextMarkdown },
    { path: OUTPUT_JSON, content: nextJson },
  ];

  if (check) {
    const stale = outputs.filter(
      (output) => !existsSync(output.path) || readFileSync(output.path, "utf8") !== output.content,
    );
    if (stale.length > 0) {
      console.error("第三方许可证清单与 Cargo.lock 不一致，请运行 npm run licenses:generate 后提交。");
      for (const output of stale) console.error(`文件：${path.relative(ROOT, output.path)}`);
      process.exit(1);
    }
    console.log(`许可证清单已是最新（${rows.length} 个 crate）。`);
    return;
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const output of outputs) writeFileSync(output.path, output.content, "utf8");
  const kb = Math.round(Buffer.byteLength(nextMarkdown) / 1024);
  const jsonKb = Math.round(Buffer.byteLength(nextJson) / 1024);
  console.log(
    `已写入 ${path.relative(ROOT, OUTPUT_MARKDOWN)}（${kb} KB）与 ${path.relative(ROOT, OUTPUT_JSON)}（${jsonKb} KB）：${rows.length} 个 crate，${ordered.length} 份许可证全文。`,
  );
  if (missing.length > 0) {
    console.log(`其中 ${missing.length} 个 crate 未随包提供许可证文件，已列在文件末尾。`);
  }
}

main();
