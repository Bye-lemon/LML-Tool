import { downloadBlob } from "@/lib/browser-download";
import type {
  WorkbenchOperation,
  WorkbenchSource_Serialize as WorkbenchSource,
  WorkbenchTool,
} from "@/lib/generated/specta-bindings";

export const DEVELOPMENT_ECOSYSTEMS = [
  { id: "all", label: "全部" },
  { id: "javascript", label: "JavaScript" },
  { id: "python", label: "Python" },
  { id: "git", label: "Git" },
  { id: "rust", label: "Rust" },
  { id: "go", label: "Go" },
  { id: "system", label: "管理器" },
] as const;

/** Availability only. Evidence strength is a separate axis, see SOURCE_STATUS. */
export type ResourceHealth = "issue" | "unknown" | "missing" | "ready";

export const HEALTH_LABEL: Record<ResourceHealth, string> = {
  issue: "需处理",
  unknown: "待验证",
  missing: "未安装",
  ready: "可运行",
};

const HEALTH_RANK: Record<ResourceHealth, number> = { issue: 0, unknown: 1, missing: 2, ready: 3 };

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
/** Evidence strength for a source address. Not a health verdict. */
export const SOURCE_STATUS: Record<string, string> = {
  verified: "已确认",
  observed: "读取配置",
  inferred: "推断",
  unknown: "未完成",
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

/** Coarse relative time for "last changed" hints; recomputed on render, not ticking. */
export function relativeTime(ms: number, now = Date.now()): string {
  const diff = Math.max(0, now - ms);
  if (diff < 60_000) return "刚刚";
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 24 * 60 * 60_000) return `${Math.floor(diff / (60 * 60_000))} 小时前`;
  return new Date(ms).toLocaleDateString();
}

export function isDevelopmentOperationActive(operation: Pick<WorkbenchOperation, "state">) {
  return ["running", "verifying", "cancel_requested"].includes(operation.state);
}

export function toolHealth(tool: WorkbenchTool, hasIssue: boolean): ResourceHealth {
  if (hasIssue || tool.status === "error" || tool.status === "off_path") return "issue";
  if (tool.status === "unknown" || tool.status === "discovered") return "unknown";
  if (tool.status === "missing") return "missing";
  return "ready";
}

export function activeInstance(tool: WorkbenchTool) {
  return tool.instances.find((instance) => instance.active) ?? tool.instances[0];
}

export function toolVersion(tool: WorkbenchTool): string | null {
  return activeInstance(tool)?.version ?? null;
}

export function toolPath(tool: WorkbenchTool): string | null {
  return activeInstance(tool)?.path ?? null;
}

export function managerLabel(manager: string | undefined): string {
  if (!manager) return "—";
  return manager === "external" ? "外部安装" : manager;
}

/** Issues first, then unknown, uninstalled, healthy; input order kept inside a group. */
export function sortForHealth<T extends { id: string }>(
  items: readonly T[],
  healthOf: (item: T) => ResourceHealth,
): T[] {
  return items
    .map((item, index) => ({ item, index, rank: HEALTH_RANK[healthOf(item)] }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.item);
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

export function filterDevelopmentSources(sources: WorkbenchSource[], ecosystem: string, search: string) {
  const query = search.trim().toLocaleLowerCase();
  return sources.filter(
    (source) =>
      (ecosystem === "all" || source.ecosystem === ecosystem) &&
      (!query ||
        [source.id, source.label, source.value ?? "", source.origin].some((value) =>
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
/**
 * 归属：管理器由 WinGet 安装；运行时（Node/Python/Rust）由各自管理器安装并管多版本；
 * 没有管理器的工具（Go、Git、GitHub CLI、Bun）由 WinGet 单版本安装/升级；
 * 组件（npm、Corepack、pnpm、pip、Cargo）跟随宿主，不单独出现在来源里。
 */
export function providersForTool(tool: string): ManagementProvider[] {
  if (tool === "node") return [{ id: "nvm", label: "nvm-windows", operations: ["install", "use", "uninstall"] }];
  if (tool === "python") return [{ id: "uv", label: "uv", operations: ["install", "use", "uninstall"] }];
  if (tool === "rustc")
    return [{ id: "rustup", label: "rustup", operations: ["install", "upgrade", "use", "uninstall"] }];
  if (["nvm", "uv", "rustup"].includes(tool)) return [winget];
  if (["bun", "git", "gh", "go"].includes(tool)) return [winget];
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
  return downloadBlob(blob, name);
}
