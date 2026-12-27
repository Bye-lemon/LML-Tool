import { activeInstance } from "@/lib/development-workbench";
import { installedVersionRows, type ManagedVersion } from "@/lib/development-versions";
import type {
  WorkbenchFact,
  WorkbenchSource_Serialize as WorkbenchSource,
  WorkbenchTool,
} from "@/lib/generated/specta-bindings";

/**
 * 开发环境页的归属模型：分组、工具角色、管理器与随宿主组件。
 * 页面、面板和详情抽屉共用同一份推导，避免各画各的“谁管谁”。
 */

export type WorkbenchGroupId = "base" | "javascript" | "python" | "rust" | "go";

export interface WorkbenchGroup {
  id: WorkbenchGroupId;
  label: string;
  /** 归到该组工具生态。 */
  ecosystems: string[];
  /** 组内默认展开的面板。 */
  primary: string;
}

export const WORKBENCH_GROUPS: readonly WorkbenchGroup[] = [
  { id: "base", label: "基础环境", ecosystems: ["system", "git"], primary: "winget" },
  { id: "javascript", label: "JavaScript", ecosystems: ["javascript"], primary: "node" },
  { id: "python", label: "Python", ecosystems: ["python"], primary: "python" },
  { id: "rust", label: "Rust", ecosystems: ["rust"], primary: "rustc" },
  { id: "go", label: "Go", ecosystems: ["go"], primary: "go" },
];

/** 详情抽屉的分页。 */
export type DetailTab = "overview" | "versions" | "sources" | "evidence";

export function groupOfEcosystem(ecosystem: string): WorkbenchGroupId {
  return WORKBENCH_GROUPS.find((group) => group.ecosystems.includes(ecosystem))?.id ?? "base";
}

/** 旧链接里的 ecosystem 取值（含 all、git、system）仍然落到一个分组。 */
export function resolveGroup(value: string | null | undefined): WorkbenchGroup {
  if (!value) return WORKBENCH_GROUPS[0];
  return (
    WORKBENCH_GROUPS.find((group) => group.id === value) ??
    WORKBENCH_GROUPS.find((group) => group.ecosystems.includes(value)) ??
    WORKBENCH_GROUPS[0]
  );
}

/** runtime：由管理器管多版本；manager：由 WinGet 装；component：随宿主；single：WinGet 单版本。 */
export type ToolRole = "runtime" | "manager" | "component" | "single" | "system";

const TOOL_ROLES: Record<string, ToolRole> = {
  node: "runtime",
  python: "runtime",
  rustc: "runtime",
  nvm: "manager",
  uv: "manager",
  rustup: "manager",
  npm: "component",
  pnpm: "component",
  corepack: "component",
  pip: "component",
  cargo: "component",
  bun: "single",
  git: "single",
  gh: "single",
  go: "single",
  winget: "system",
};

export function toolRole(id: string): ToolRole {
  return TOOL_ROLES[id] ?? "single";
}

/** 组件由哪个宿主运行时提供；面板只画宿主，组件以 chips 出现。 */
const COMPONENT_HOSTS: Record<string, string> = {
  npm: "node",
  pnpm: "node",
  corepack: "node",
  pip: "python",
  cargo: "rustc",
};

export function hostOf(id: string): string | undefined {
  return COMPONENT_HOSTS[id];
}

export function isComponent(id: string): boolean {
  return id in COMPONENT_HOSTS;
}

export function componentIds(hostId: string): string[] {
  return Object.keys(COMPONENT_HOSTS).filter((id) => COMPONENT_HOSTS[id] === hostId);
}

/** 运行时的管理器候选，按优先顺序；实际管理器以检测到的安装路径为准。 */
const RUNTIME_MANAGERS: Record<string, string[]> = {
  node: ["nvm", "fnm", "volta"],
  python: ["uv"],
  rustc: ["rustup"],
};

export function managerFor(tool: WorkbenchTool, tools: WorkbenchTool[]): WorkbenchTool | undefined {
  const candidates = RUNTIME_MANAGERS[tool.id] ?? [];
  if (!candidates.length) return undefined;
  const hint = activeInstance(tool)?.manager;
  const byId = (id: string | undefined) => (id ? tools.find((item) => item.id === id) : undefined);
  const hinted = candidates.find((id) => id === hint);
  // 检测到的管理器不在工具目录里（如 fnm、volta）时如实返回空，不伪装成 nvm。
  if (hinted) return byId(hinted);
  return candidates.map(byId).find((item) => item?.status === "ready") ?? candidates.map(byId).find(Boolean);
}

/** 版本操作走哪个提供方：运行时用管理器，管理器与单版本工具用 WinGet，组件跟随宿主。 */
export function providerFor(tool: WorkbenchTool, tools: WorkbenchTool[]): string {
  const role = toolRole(tool.id);
  if (role === "runtime") return managerFor(tool, tools)?.id ?? "";
  if (role === "manager" || role === "single") return "winget";
  return "";
}

/** 面板集合：去掉随宿主组件，主运行时在前，管理器次之。 */
export function panelsOf(tools: WorkbenchTool[], group: WorkbenchGroup): WorkbenchTool[] {
  return tools
    .filter((tool) => group.ecosystems.includes(tool.ecosystem) && !isComponent(tool.id))
    .map((tool, index) => ({
      tool,
      index,
      rank: tool.id === group.primary ? 0 : toolRole(tool.id) === "manager" ? 1 : 2,
    }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.tool);
}

export interface ComponentChip {
  id: string;
  label: string;
  version: string | null;
}

export function componentChips(tool: WorkbenchTool, tools: WorkbenchTool[]): ComponentChip[] {
  const host = isComponent(tool.id) ? hostOf(tool.id) : tool.id;
  if (!host) return [];
  return componentIds(host)
    .map((id) => tools.find((item) => item.id === id))
    .filter((item): item is WorkbenchTool => !!item)
    .map((item) => ({ id: item.id, label: item.label, version: versionFromText(activeInstance(item)?.version) }));
}

/** 版本号可能带前缀或说明（v22.24.0、Python 3.12.10、go version go1.24.1），只取数字段。 */
export function versionFromText(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.match(/(\d+\.\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.-]+)?)/)?.[1] ?? null;
}

function numericParts(version: string): number[] {
  return version
    .replace(/^v/i, "")
    .split(/[-+]/)[0]
    .split(".")
    .map((part) => {
      const value = Number.parseInt(part, 10);
      return Number.isFinite(value) ? value : 0;
    });
}

/** 版本降序；非数字段（stable/beta）退到字符串比较。 */
export function compareVersionsDesc(left: string, right: string): number {
  const first = numericParts(left);
  const second = numericParts(right);
  const length = Math.max(first.length, second.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (second[index] ?? 0) - (first[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return right.localeCompare(left);
}

export interface VersionRows {
  rows: ManagedVersion[];
  /** 当前使用（active 或 default），面板钉在顶部。 */
  current: ManagedVersion[];
  /** 其余已安装版本；本机检测到的安装也算已安装。 */
  installed: ManagedVersion[];
  /** 只在详情里出现的可安装候选。 */
  installable: ManagedVersion[];
}

export function versionRows(input: {
  provider: string;
  tool: WorkbenchTool;
  facts: WorkbenchFact[];
  /** WinGet 已登记版本（仅 provider === "winget"）。 */
  confirmed?: { version: string; label: string }[];
  /** 查询到的候选版本。 */
  available?: ManagedVersion[];
  /** 本机检测到的安装该怎么说（WinGet 核验状态不同）。 */
  detectedLabel?: string;
}): VersionRows {
  const { provider, tool, facts } = input;
  const factRows = provider && provider !== "winget" ? installedVersionRows(provider, facts).rows : [];
  const confirmed: ManagedVersion[] = (input.confirmed ?? []).map((entry) => ({
    version: entry.version,
    installed: true,
    active: false,
    default: false,
    statusLabel: entry.label,
  }));
  const detected: ManagedVersion[] = [];
  for (const instance of tool.instances) {
    if (instance.status !== "ready") continue;
    const version = versionFromText(instance.version);
    if (!version) continue;
    // WinGet 已登记的版本不重复成为“检测到”；只把当前命中标出来。
    const registered = confirmed.find((row) => row.version === version);
    if (registered) {
      registered.active = registered.active || instance.active;
      continue;
    }
    if (detected.some((row) => row.version === version)) continue;
    detected.push({
      version,
      installed: false,
      active: instance.active,
      default: false,
      detected: true,
      unmanaged: provider === "winget" && !confirmed.some((row) => row.version === version),
      statusLabel: input.detectedLabel ?? "本机检测到",
    });
  }
  const known = [...confirmed, ...detected, ...factRows];
  const available = (input.available ?? []).filter((row) => !known.some((local) => local.version === row.version));
  const byVersion = new Map<string, ManagedVersion>();
  for (const row of [...known, ...available]) {
    const previous = byVersion.get(row.version);
    byVersion.set(row.version, {
      ...row,
      active: previous?.active === true || row.active,
      default: previous?.default === true || row.default,
      installed: previous?.installed === true || row.installed,
      detected: previous?.detected === true || row.detected,
      unmanaged: previous?.unmanaged === true || row.unmanaged,
      statusLabel: previous?.statusLabel ?? row.statusLabel,
    });
  }
  const rows = [...byVersion.values()];
  const pinned = (row: ManagedVersion) => row.active || row.default;
  const descending = (left: ManagedVersion, right: ManagedVersion) => compareVersionsDesc(left.version, right.version);
  return {
    rows,
    current: rows.filter(pinned).sort(descending),
    installed: rows.filter((row) => !pinned(row) && (row.installed || row.detected)).sort(descending),
    installable: rows.filter((row) => !row.installed && !row.detected).sort(descending),
  };
}

export function filterVersionRows(rows: ManagedVersion[], query: string): ManagedVersion[] {
  const value = query.trim().toLocaleLowerCase();
  if (!value) return rows;
  return rows.filter((row) =>
    [row.version, row.statusLabel ?? ""].some((text) => text.toLocaleLowerCase().includes(value)),
  );
}

/** WinGet 候选里取最高版本；单版本工具升级只提交这一个版本，不铺候选列表。 */
export function latestVersion(rows: ManagedVersion[]): string | null {
  const ordered = [...rows].sort((left, right) => compareVersionsDesc(left.version, right.version));
  return ordered.find((row) => /^\d/.test(row.version))?.version ?? ordered[0]?.version ?? null;
}

export function sourcesOfGroup(sources: WorkbenchSource[], group: WorkbenchGroup): WorkbenchSource[] {
  return sources.filter((source) => group.ecosystems.includes(source.ecosystem));
}

export function sourceForTool(tool: WorkbenchTool, sources: WorkbenchSource[]): WorkbenchSource | undefined {
  return sources.find((source) => source.ecosystem === tool.ecosystem);
}

/** 该生态里已经写到环境变量的源；面板只显示实际存在的变量名。 */
export function envVarsOf(sources: WorkbenchSource[]): { name: string; value: string | null }[] {
  const names = new Map<string, string | null>();
  for (const source of sources) {
    for (const layer of source.layers) {
      const match = layer.label.match(/(?:应用进程|Windows 用户)\s+([A-Z][A-Z0-9_]+)/);
      if (match && !names.has(match[1])) names.set(match[1], layer.status === "unknown" ? null : layer.value);
    }
  }
  return [...names].map(([name, value]) => ({ name, value }));
}

/** 当前地址写在哪里：读取到的用户配置文件，或该源的用户环境变量。 */
export function writeTargetOf(source: WorkbenchSource): string {
  const origin = source.origin.trim();
  if (/^[A-Za-z]:[\\/]/.test(origin)) return origin;
  const env = origin.match(/([A-Z][A-Z0-9_]+)\s*$/);
  return env ? "用户环境变量 " + env[1] : "由工具的配置文件决定";
}
