import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";

const root = fileURLToPath(new URL("../", import.meta.url));
const launcher = fileURLToPath(new URL("../node_modules/@colbymchenry/codegraph/npm-shim.js", import.meta.url));

if (!existsSync(launcher)) {
  process.stderr.write("CodeGraph 尚未安装，请先在工作区执行 npm install。\n");
  process.exit(1);
}

const args = process.argv.slice(2);
const result = spawnSync(process.execPath, [launcher, ...(args.length ? args : ["--help"])], {
  cwd: root,
  stdio: "inherit",
  windowsHide: true,
  env: {
    ...process.env,
    // Keep CLI and MCP on the same current index; preserve the legacy .codegraph.
    CODEGRAPH_DIR: ".codegraph-workspace",
    CODEGRAPH_NO_DOWNLOAD: "1",
    CODEGRAPH_TELEMETRY: "off",
    DO_NOT_TRACK: "1",
    CODEGRAPH_HOST_PPID: String(process.ppid),
  },
});

if (result.error) process.stderr.write(`CodeGraph 启动失败：${result.error.message}\n`);
process.exit(result.status ?? 1);
