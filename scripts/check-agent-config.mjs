import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

// CI gate for agent-facing prose. It keeps the remaining Markdown small, reachable,
// and free of the plan/summary workflow this repository no longer uses.
const root = process.cwd();
const errors = [];
const roots = ["AGENTS.md", "README.md", "SECURITY.md", "TODO4Human.md"];
// Third-party sources, generated license texts and the CLI skill template shipped inside the product are not repository context.
const vendorPrefixes = ["vendor/", "src-tauri/vendor/", "src-tauri/licenses/", "src-tauri/src/samples/"];
const isVendor = (file) => vendorPrefixes.some((prefix) => file.startsWith(prefix));

function git(args) {
  const cacheDir = path.join(root, "node_modules", ".cache");
  fs.mkdirSync(cacheDir, { recursive: true });
  const temp = path.join(cacheDir, `dsh-agent-docs-${process.pid}-${Date.now()}.txt`);
  const fd = fs.openSync(temp, "w");
  // stdout goes to a file descriptor: the DSH sandbox rejects piped child stdout.
  const result = spawnSync("git", args, { cwd: root, stdio: ["ignore", fd, "inherit"] });
  fs.closeSync(fd);
  const output = fs.readFileSync(temp, "utf8");
  fs.rmSync(temp, { force: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return output;
}

const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
const markdown = tracked.filter((file) => file.endsWith(".md") && !isVendor(file));
const markdownSet = new Set(markdown);

// 1. Plans, audits and acceptance records belong in git history, not in the tree.
const forbidden = [
  [/^docs\/plans\//, "docs/plans/ 计划目录不得跟踪（git 历史即档案）"],
  [/^docs\/audits\//, "docs/audits/ 审计目录不得跟踪"],
  [/^docs\/acceptance\//, "docs/acceptance/ 验收目录不得跟踪"],
  [/^docs\/.*-(plan|audit|todo)\.md$/i, "docs 下的 plan/audit/todo 文件不得跟踪"],
];
for (const file of tracked) {
  for (const [pattern, message] of forbidden) {
    if (pattern.test(file)) errors.push(`${message}: ${file}`);
  }
}

// 2. Only the root router, user entry points and the backlog may live at the root.
for (const file of markdown) {
  if (!file.includes("/") && !roots.includes(file)) {
    errors.push(`根目录 Markdown 只允许 ${roots.join(" / ")}；其余内容并入它们或删除: ${file}`);
  }
}

// 3. Every Markdown file must be reachable from a root via relative links.
function linksOf(file) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  const links = [];
  for (const match of text.matchAll(/\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    let target = match[1].trim();
    if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
    const hash = target.indexOf("#");
    if (hash >= 0) target = target.slice(0, hash);
    if (!target || /^(https?:|mailto:|#|\/)/.test(target)) continue;
    try {
      target = decodeURIComponent(target);
    } catch {
      /* keep raw */
    }
    links.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), target)));
  }
  return links;
}

const graph = new Map();
for (const file of markdown) {
  const links = linksOf(file);
  graph.set(file, links);
  for (const target of links) {
    if (target.endsWith(".md") && !markdownSet.has(target)) {
      errors.push(`悬空 Markdown 链接: ${file} -> ${target}`);
    }
  }
}

const reached = new Set();
const queue = roots.filter((file) => markdownSet.has(file));
for (const file of roots) {
  if (!markdownSet.has(file)) errors.push(`缺少根指令文件: ${file}`);
}
while (queue.length > 0) {
  const file = queue.shift();
  if (reached.has(file)) continue;
  reached.add(file);
  for (const target of graph.get(file) ?? []) {
    if (markdownSet.has(target) && !reached.has(target)) queue.push(target);
  }
}
for (const file of markdown) {
  if (!reached.has(file)) errors.push(`未被根路由链接到的 Markdown: ${file}`);
}

// 4. Keep the always-injected router small and free of plan/summary workflow prose.
const AGENTS_MAX_LINES = 120;
const AGENTS_MAX_BYTES = 10_000;
const agentsPath = path.join(root, "AGENTS.md");
const agents = fs.readFileSync(agentsPath, "utf8");
const agentsLines = agents.split("\n").length;
const agentsBytes = fs.statSync(agentsPath).size;
if (agentsLines > AGENTS_MAX_LINES) errors.push(`AGENTS.md ${agentsLines} 行，超过 ${AGENTS_MAX_LINES} 行上限`);
if (agentsBytes > AGENTS_MAX_BYTES) errors.push(`AGENTS.md ${agentsBytes} 字节，超过 ${AGENTS_MAX_BYTES} 字节上限`);
const planProse = /docs\/(plans|audits|acceptance)|计划文件|PLAN\.md|PR 摘要|功能摘要|持续更新.*计划/i;
for (const file of ["AGENTS.md", "README.md"]) {
  if (planProse.test(fs.readFileSync(path.join(root, file), "utf8"))) {
    errors.push(`${file} 不得要求维护计划文件或按 PR 写功能摘要`);
  }
}

// 5. Mechanical conventions that are cheaper to assert here than to describe.
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const reactSdk = pkg.dependencies?.["@ui-sdk/react"];
const coreSdk = pkg.dependencies?.["@ui-sdk/core"];
if (!reactSdk || !coreSdk) errors.push("package.json 缺少 @ui-sdk/react 或 @ui-sdk/core");
else {
  if (reactSdk !== coreSdk) errors.push(`@ui-sdk/react 与 @ui-sdk/core 版本不一致: ${reactSdk} / ${coreSdk}`);
  if (/^[\^~]/.test(reactSdk)) errors.push(`@ui-sdk 版本必须精确锁定，不得使用范围: ${reactSdk}`);
}
const indexCss = fs.readFileSync(path.join(root, "src/index.css"), "utf8");
if (indexCss.includes("@ui-sdk/core/web.css")) errors.push("src/index.css 不得引入 @ui-sdk/core/web.css");

// 6. Shared development components: no ad-hoc rows or native buttons.
// New row layouts belong in WorkbenchListRow; new status marks in WorkbenchStatus.
const sharedDirs = ["src/components/development/", "src/pages/toolchains/"];
const sharedFiles = tracked.filter(
  (file) =>
    file.endsWith(".tsx") &&
    sharedDirs.some((prefix) => file.startsWith(prefix)) &&
    file !== "src/components/development/WorkbenchListRow.tsx",
);
for (const file of sharedFiles) {
  // 已跟踪但本次已删除的文件（git rm 之前）不参与扫描。
  if (!fs.existsSync(path.join(root, file))) continue;
  const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
  lines.forEach((line, index) => {
    if (line.includes("border-t px-3 py-2")) {
      errors.push(`列表行复用 WorkbenchListRow，不复制行边框与间距: ${file}:${index + 1}`);
    }
    if (line.includes("<button")) {
      errors.push(
        `原生 <button> 只用于窗口 chrome、整行点击项或浮层 part；改用 Button 或 WorkbenchListRow: ${file}:${index + 1}`,
      );
    }
  });
}

if (errors.length > 0) {
  console.error(`agent-config check failed (${errors.length}):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

const docsBytes = markdown.reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0);
console.log(
  `agent-config check passed: ${markdown.length} tracked Markdown, ${reached.size} reachable, ${docsBytes} bytes; AGENTS.md ${agentsLines} lines / ${agentsBytes} bytes.`,
);
if (process.argv.includes("--json")) {
  console.log(
    JSON.stringify({ markdown: markdown.length, reachable: reached.size, docsBytes, agentsLines, agentsBytes }),
  );
}