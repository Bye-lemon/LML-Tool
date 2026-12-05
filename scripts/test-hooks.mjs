import { spawnSync } from "node:child_process";

// pre-commit 集成测试会实际调用 git、eslint、cargo。DSH 沙箱禁止这些子进程，
// 因此沙箱内明确跳过并提示；普通终端仍执行完整的 node:test。
const inDsh = Boolean(process.env.DSH_SESSION_ID || process.env.DSH_SHELL);
if (inDsh) {
  console.log("[test:hooks] DSH 沙箱跳过 pre-commit 集成测试；请在普通终端运行 npm run test:hooks。");
  process.exit(0);
}

const result = spawnSync(process.execPath, ["--test", "scripts/pre-commit.test.mjs"], { stdio: "inherit" });
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);