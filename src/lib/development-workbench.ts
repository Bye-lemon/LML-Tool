import type { WorkbenchOperation, WorkbenchTool } from "@/lib/generated/ipc-types";

export const DEVELOPMENT_ECOSYSTEMS = [
  { id: "all", label: "全部" },
  { id: "javascript", label: "JavaScript" },
  { id: "python", label: "Python" },
  { id: "git", label: "Git" },
  { id: "rust", label: "Rust" },
  { id: "go", label: "Go" },
  { id: "system", label: "管理器" },
] as const;

export const TOOL_STATUS: Record<string, string> = {
  ready: "可运行",
  missing: "未找到",
  off_path: "PATH 不可见",
  error: "运行失败",
  unknown: "待验证",
  discovered: "已发现，未运行",
};
export const OPERATION_LABELS: Record<string, string> = {
  install: "安装版本",
  upgrade: "更新版本",
  use: "设置默认",
  uninstall: "移除版本",
};
export const OPERATION_STATES: Record<string, string> = {
  running: "执行中",
  verifying: "验证中",
  cancel_requested: "正在停止",
  succeeded: "验证通过",
  needs_verification: "已执行，待验证",
  failed: "执行失败",
  cancelled: "已停止",
};
export const SOURCE_STATUS: Record<string, string> = {
  verified: "工具已确认",
  observed: "读取配置",
  inferred: "配置推断",
  unknown: "检测未完成",
};
export const DOWNLOAD_STATUS: Record<string, string> = {
  reachable: "地址可达",
  redirect: "需要检查重定向",
  auth_error: "访问被拒绝",
  http_error: "HTTP 错误",
  body_error: "数据读取失败",
  timeout: "连接或读取超时",
  connection_error: "连接失败",
  request_error: "请求失败",
};

export function isDevelopmentOperationActive(operation: Pick<WorkbenchOperation, "state">) {
  return ["running", "verifying", "cancel_requested"].includes(operation.state);
}

export function filterDevelopmentTools(tools: WorkbenchTool[], ecosystem: string, search: string) {
  const query = search.trim().toLocaleLowerCase();
  return tools.filter(
    (tool) =>
      (ecosystem === "all" || tool.ecosystem === ecosystem) &&
      (!query ||
        [tool.id, tool.label, ...tool.instances.flatMap((i) => [i.path, i.version ?? "", i.manager])].some((value) =>
          value.toLocaleLowerCase().includes(query),
        )),
  );
}

export interface ManagementProvider {
  id: string;
  label: string;
  operations: string[];
}
const winget: ManagementProvider = { id: "winget", label: "WinGet", operations: ["install", "upgrade", "uninstall"] };
export function providersForTool(tool: string): ManagementProvider[] {
  if (tool === "node")
    return [
      { id: "fnm", label: "fnm", operations: ["install", "use", "uninstall"] },
      { id: "nvm", label: "nvm-windows", operations: ["install", "use", "uninstall"] },
      winget,
    ];
  if (tool === "python") return [{ id: "uv", label: "uv", operations: ["install", "use", "uninstall"] }];
  if (tool === "rustc")
    return [{ id: "rustup", label: "rustup", operations: ["install", "upgrade", "use", "uninstall"] }];
  if (["pnpm", "fnm", "nvm", "bun", "uv", "git", "gh", "rustup", "go"].includes(tool)) return [winget];
  return [];
}

export function defaultProvider(tool: WorkbenchTool, tools: WorkbenchTool[]) {
  const providers = providersForTool(tool.id);
  const active = tool.instances.find((i) => i.active);
  return (
    providers.find((p) => p.id === active?.manager)?.id ??
    providers.find((p) => tools.some((t) => t.id === p.id && t.status === "ready"))?.id ??
    providers[0]?.id ??
    ""
  );
}

export function downloadDevelopmentReport(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
