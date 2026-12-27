import { spawnSync } from "node:child_process";
import process from "node:process";
import console from "node:console";
import { existsSync } from "node:fs";
import { ESLint } from "eslint";
import * as prettier from "prettier";

function git(args) {
  const result = spawnSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || "Unable to read the Git index.");
  return result.stdout;
}

function paths(args) {
  return git(args).split("\0").filter(Boolean);
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed. Fix the reported issues and stage the changes.`);
}

const isFrontend = (path) => /^(src|tests)\//.test(path);
// Cargo also embeds resources and fixtures; these inputs must match the index too.
const isRust = (path) =>
  path.startsWith("src-tauri/") || path.startsWith("tests/data/") || path === "rust-toolchain.toml";
const isConfig = (path) =>
  /^(package(-lock)?\.json|eslint(\.compiler)?\.config\.js|\.prettierrc|\.prettierignore|\.editorconfig|scripts\/react-compiler-scope\.mjs)$/.test(
    path,
  );
const isAgentDocs = (path) => path === "AGENTS.md" || path === "README.md" || path.startsWith("docs/");

try {
  process.chdir(git(["rev-parse", "--show-toplevel"]).trim());
  const staged = paths(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMRD"]);
  const changed = paths(["diff", "--name-only", "-z"]);
  const unstagedInputs = changed.concat(paths(["ls-files", "--others", "--exclude-standard", "-z"]));
  if (staged.length === 0) {
    console.log("No staged changes to check.");
  } else {
    // Config files are loaded by the tools from disk; require them to match the index.
    if (staged.some((path) => isFrontend(path) || isConfig(path)) && unstagedInputs.some(isConfig))
      throw new Error("Stage or restore tool configuration changes before running the hook.");
    const eslint = new ESLint();
    const results = [];
    let formatFailed = false;
    const existing = new Set(paths(["ls-files", "--cached", "-z"]));
    for (const path of staged.filter(
      (path) => existing.has(path) && isFrontend(path) && /\.(ts|tsx|css|js|mjs)$/.test(path),
    )) {
      const text = git(["show", `:${path}`]);
      if (/\.(ts|tsx|css)$/.test(path) || /^tests\/.*\.mjs$/.test(path)) {
        const fileInfo = await prettier.getFileInfo(path, {
          ignorePath: existsSync(".prettierignore") ? ".prettierignore" : undefined,
        });
        if (!fileInfo.ignored) {
          const options = (await prettier.resolveConfig(path)) ?? {};
          if (!(await prettier.check(text, { ...options, filepath: path }))) {
            console.error(`Formatting failed in staged file: ${path}`);
            formatFailed = true;
          }
        }
      }
      if (/\.(ts|tsx|js|mjs)$/.test(path)) results.push(...(await eslint.lintText(text, { filePath: path })));
    }
    const lintFailed = results.some((result) => result.errorCount || result.warningCount);
    if (lintFailed) console.error((await eslint.loadFormatter("stylish")).format(results));
    if (formatFailed || lintFailed)
      throw new Error("Run npm run format / npm run lint:ci, fix the issues, then stage the fixes.");

    if (staged.some(isConfig)) {
      if (unstagedInputs.some(isFrontend))
        throw new Error("Stage or restore frontend changes before checking a configuration change.");
      run(process.execPath, ["node_modules/eslint/bin/eslint.js", "src", "tests", "--max-warnings", "0"]);
      run(process.execPath, [
        "node_modules/prettier/bin/prettier.cjs",
        "--check",
        "src/**/*.{ts,tsx,css}",
        "tests/**/*.{ts,tsx,mjs}",
      ]);
    }
    if (staged.some(isRust)) {
      if (unstagedInputs.some(isRust))
        throw new Error("Stage or restore Rust changes before Cargo checks so the checked code matches the commit.");
      run("cargo", ["fmt", "--manifest-path", "src-tauri/Cargo.toml", "--all", "--", "--check"]);
      run("cargo", ["clippy", "--manifest-path", "src-tauri/Cargo.toml", "--lib", "--tests", "--", "-D", "warnings"]);
    }
    // The fixture repositories used by pre-commit.test.mjs have no root router.
    if (staged.some((path) => isAgentDocs(path) || path === "package.json") && existsSync("AGENTS.md")) {
      run(process.execPath, ["scripts/check-agent-config.mjs"]);
    }
    console.log("Pre-commit checks passed.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
