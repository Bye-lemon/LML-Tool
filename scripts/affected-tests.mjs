import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// 本地按改动的静态 import 图选测试，只负责三件事：判定要不要全量、拼出 Vitest 命令、
// 把"零命中"当失败而不是通过。全量分片仍是 CI 与发版的信任来源，本脚本只缩短本地反馈时间。

const root = process.cwd();
const VITEST = "node_modules/vitest/vitest.mjs";
const SHIM = "./scripts/vite-sandbox-shim.cjs";
const COMMON = ["--configLoader", "native", "--maxWorkers=1", "--testTimeout=30000"];
const CACHE = "node_modules/.cache";

// 临时文件留在仓库内的 node_modules 下：os.tmpdir() 在缺少 TMP/TEMP 的环境会落成相对路径。
function cachePath(name) {
  fs.mkdirSync(path.join(root, CACHE), { recursive: true });
  return path.join(CACHE, name);
}

// 静态图上扇出到 70%~80% 用例的入口。改它们时子集没有意义，直接全量。
const HUB_FILES = [
  "src/lib/utils.ts",
  "src/lib/toast.ts",
  "src/lib/feedback.ts",
  "src/lib/query-client.ts",
  "src/lib/tools-constants.ts",
  "src/lib/command-error.ts",
  "src/lib/routes.ts",
  "src/lib/tauri-commands.ts",
  "src/lib/model-toolchain-command.ts",
];

const TEST_FILE = /^tests\/.*\.test\.(ts|tsx|mjs)$/;

function scope(kind, reason, test) {
  return { kind, reason, test };
}

// 顺序即优先级：先命中先归属。新增共享模块时把路径补进这里，否则会被当成普通子集。
const RULES = [
  scope("full", "测试基础设施变更，静态选择器本身不再可信", (file) =>
    [
      "vite.config.js",
      "package.json",
      "package-lock.json",
      "scripts/react-compiler-scope.mjs",
      "scripts/browser-dependencies.mjs",
      "scripts/vite-sandbox-shim.cjs",
      "tests/setup.ts",
    ].includes(file),
  ),
  scope(
    "none",
    "文档改动",
    (file) =>
      file.endsWith(".md") || file.startsWith("docs/") || ["LICENSE", "SECURITY.md", "TODO4Human.md"].includes(file),
  ),
  scope(
    "none",
    "仓库与工具配置，由 lint / typecheck 门禁覆盖",
    (file) =>
      file.startsWith(".github/") ||
      file.startsWith(".vscode/") ||
      file.startsWith(".prettierrc") ||
      [".gitignore", ".editorconfig", ".prettierignore", "rust-toolchain.toml"].includes(file) ||
      /^eslint(\.[a-z]+)?\.config\.js$/.test(file) ||
      /^tsconfig(\.[a-z]+)?\.json$/.test(file),
  ),
  scope("none", "Rust 改动与 IPC 漂移由 cargo test --lib（含 ipc_bindings::tests::bindings_are_current）覆盖", (file) =>
    file.startsWith("src-tauri/"),
  ),
  scope(
    "subset",
    "有 Vitest 测试直接导入的脚本，交给 vitest related 选择对应测试",
    (file) => file === "scripts/affected-tests.mjs",
  ),
  scope("none", "脚本由自身入口与 test:hooks 覆盖", (file) => file.startsWith("scripts/")),
  scope(
    "none",
    "独立冒烟脚本与 Python 测试不在 Vitest 范围内",
    (file) => file.startsWith("tests/smoke/") || file.endsWith(".py"),
  ),
  scope(
    "full",
    "共享面改动：多数用例都会经过它",
    (file) =>
      file.startsWith("src/components/ui/") ||
      file.startsWith("src/types/") ||
      file.startsWith("src/lib/generated/") ||
      file === "src/main.tsx" ||
      file === "src/index.css" ||
      HUB_FILES.includes(file),
  ),
  scope("subset", "测试文件自身", (file) => TEST_FILE.test(file)),
  scope("subset", "按 import 图选相关测试", (file) => file.startsWith("src/")),
  scope("full", "共享测试夹具或数据", (file) => file.startsWith("tests/")),
  scope("full", "未归类的改动按全量处理", () => true),
];

const DECISIONS = { full: "全量", subset: "受影响子集", none: "无需运行前端用例" };

function normalize(file) {
  return file.trim().replaceAll("\\", "/").replace(/^\.\//, "");
}

export function classifyChanges(changed) {
  const files = changed.map(normalize).filter(Boolean);
  const hits = files.map((file) => ({ path: file, ...RULES.find((rule) => rule.test(file)) }));
  const triggers = hits.filter((hit) => hit.kind === "full");
  if (triggers.length > 0) return { decision: "full", files, triggers };
  const selected = hits.filter((hit) => hit.kind === "subset").map((hit) => hit.path);
  if (selected.length > 0) return { decision: "subset", files: selected, triggers: [] };
  return { decision: "none", files: [], triggers: [] };
}

export function vitestArgs(plan, jsonReport) {
  if (plan.decision === "full") return ["run", ...COMMON];
  return [
    "related",
    "--run",
    ...COMMON,
    "--reporter=default",
    "--reporter=json",
    `--outputFile.json=${jsonReport}`,
    ...plan.files,
  ];
}

// 输出写文件描述符：DSH 沙箱里子进程的管道 stdout 会被拒绝，仓库其它脚本同样这么做。
function git(names) {
  const temp = cachePath(`git-${process.pid}-${Date.now()}.txt`);
  const fd = fs.openSync(temp, "w");
  const result = spawnSync("git", names, { cwd: root, stdio: ["ignore", fd, "inherit"] });
  fs.closeSync(fd);
  const output = fs.readFileSync(temp, "utf8");
  fs.rmSync(temp, { force: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${names.join(" ")} 失败`);
  return output;
}

export function changedFiles(base = "HEAD") {
  const tracked = git(["diff", "--name-only", "-z", base, "--"]).split("\0");
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0");
  return [...new Set([...tracked, ...untracked].filter(Boolean))];
}

function runVitest(args) {
  const result = spawnSync(process.execPath, ["--require", SHIM, VITEST, ...args], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function affectedCount(file) {
  try {
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(report.testResults) ? report.testResults.length : null;
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const options = { base: "HEAD", files: null, print: false, fallback: true };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--print") options.print = true;
    else if (arg === "--no-fallback") options.fallback = false;
    else if (arg === "--base") {
      options.base = argv[index + 1] ?? "HEAD";
      index += 1;
    } else if (arg.startsWith("--base=")) options.base = arg.slice("--base=".length);
    else if (arg === "--files") {
      options.files = splitFiles(argv[index + 1]);
      index += 1;
    } else if (arg.startsWith("--files=")) options.files = splitFiles(arg.slice("--files=".length));
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

function splitFiles(value) {
  return (value ?? "").split(",").map(normalize).filter(Boolean);
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`[test:affected] ${error.message}`);
    return 2;
  }

  let changed;
  try {
    changed = options.files ?? changedFiles(options.base);
  } catch (error) {
    console.error(`[test:affected] 无法读取改动：${error.message}`);
    console.error("[test:affected] 用 npm test 跑全量。");
    return 2;
  }
  if (changed.length === 0) {
    console.log("[test:affected] 没有检测到改动，跳过。");
    return 0;
  }

  const plan = classifyChanges(changed);
  console.log(`[test:affected] ${changed.length} 个改动文件 → ${DECISIONS[plan.decision]}`);
  for (const trigger of plan.triggers) console.log(`  ! ${trigger.path}：${trigger.reason}`);
  if (plan.decision === "subset") console.log(`  选中：${plan.files.join(", ")}`);

  if (options.print) {
    if (plan.decision === "none") console.log("  不执行测试命令。");
    else console.log(`  命令：node ${VITEST} ${vitestArgs(plan, "<json-report>").join(" ")}`);
    return 0;
  }
  if (plan.decision === "none") {
    console.log("[test:affected] 本次改动不影响 Vitest 用例；Rust 改动请跑 cargo test --lib。");
    return 0;
  }
  if (plan.decision === "full") return runVitest(vitestArgs(plan));

  const report = cachePath(`affected-report-${process.pid}.json`);
  const reportPath = path.relative(root, report).split(path.sep).join("/");
  fs.rmSync(report, { force: true });
  const code = runVitest(vitestArgs(plan, reportPath));
  const count = affectedCount(report);
  fs.rmSync(report, { force: true });
  if (count !== 0) return code;

  if (!options.fallback) {
    console.error("[test:affected] 没有测试静态引用这些改动：补测试，或去掉 --no-fallback 让它回退全量。");
    return 3;
  }
  console.warn("[test:affected] 没有测试静态引用这些改动，回退全量。");
  return runVitest(vitestArgs({ decision: "full", files: [], triggers: [] }));
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
