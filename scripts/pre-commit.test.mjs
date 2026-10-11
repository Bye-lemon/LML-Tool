import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";

const hook = fileURLToPath(new URL("./pre-commit.mjs", import.meta.url));

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "lml-precommit-"));
  mkdirSync(join(cwd, "src"));
  mkdirSync(join(cwd, "tests"));
  writeFileSync(join(cwd, "eslint.config.mjs"), 'export default [{ rules: { "no-debugger": "warn" } }];\n');
  writeFileSync(join(cwd, ".prettierrc"), '{"semi":true,"endOfLine":"lf"}\n');
  function git(...args) {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  git("init", "--quiet");
  git("add", ".");
  git(
    "-c",
    "user.name=Hook Test",
    "-c",
    "user.email=hook@example.invalid",
    "-c",
    "core.hooksPath=",
    "commit",
    "--quiet",
    "-m",
    "fixture",
  );
  return {
    cwd,
    git,
    write(path, text) {
      writeFileSync(join(cwd, path), text);
    },
    check() {
      return spawnSync(process.execPath, [hook], { cwd, encoding: "utf8" });
    },
  };
}

test("rejects invalid staged formatting even when the working file is fixed", () => {
  const f = fixture();
  const path = "tests/含 空格.mjs";
  f.write(path, "export const value=1\n");
  f.git("add", "--", path);
  f.write(path, "export const value = 1;\n");
  const before = f.git("diff", "--cached");
  const result = f.check();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /Formatting failed in staged file/);
  assert.equal(f.git("diff", "--cached"), before);
  assert.equal(readFileSync(join(f.cwd, path), "utf8"), "export const value = 1;\n");
});

test("accepts valid staged content and preserves invalid unstaged changes", () => {
  const f = fixture();
  f.write("src/partial.js", "export const value = 1;\n");
  f.git("add", "src/partial.js");
  f.write("src/partial.js", "debugger;\n");
  const before = f.git("diff", "--cached");
  const result = f.check();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(f.git("diff", "--cached"), before);
  assert.equal(readFileSync(join(f.cwd, "src/partial.js"), "utf8"), "debugger;\n");
});

test("blocks lint warnings and skips deleted source files", () => {
  const f = fixture();
  f.write("src/warning.js", "debugger;\n");
  f.git("add", "src/warning.js");
  assert.equal(f.check().status, 1);
  f.git("rm", "--cached", "src/warning.js");
  assert.equal(f.check().status, 0);
});

test("blocks Rust partial staging before invoking Cargo", () => {
  const f = fixture();
  mkdirSync(join(f.cwd, "src-tauri"));
  f.write("src-tauri/example.rs", "fn main() {}\n");
  f.git("add", "src-tauri/example.rs");
  f.write("src-tauri/example.rs", "fn main() { panic!(); }\n");
  const result = f.check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Stage or restore Rust changes/);
});

test("blocks unstaged Rust toolchain changes before Cargo", () => {
  const f = fixture();
  mkdirSync(join(f.cwd, "src-tauri"));
  f.write("src-tauri/example.rs", "fn main() {}\n");
  f.git("add", "src-tauri/example.rs");
  f.write("rust-toolchain.toml", '[toolchain]\nchannel = "1.94.0"\n');
  const result = f.check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Stage or restore Rust changes/);
});

test("blocks unstaged configuration when checking staged frontend", () => {
  const f = fixture();
  f.write("src/valid.js", "export const value = 1;\n");
  f.git("add", "src/valid.js");
  f.write(".prettierrc", '{"semi":false}\n');
  const result = f.check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Stage or restore tool configuration/);
});
